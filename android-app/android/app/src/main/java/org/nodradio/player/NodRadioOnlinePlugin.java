package org.nodradio.player;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.qrcode.QRCodeWriter;
import java.io.ByteArrayOutputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "NodRadioOnline")
public class NodRadioOnlinePlugin extends Plugin {
    private static final String PROVIDER = "https://api.siliconflow.cn/v1/";
    private static final String MODEL = "Qwen/Qwen3.5-9B";
    private static final String SESSION = "netease-session";
    private static final String KEY = "siliconflow-key";
    private static final int AUDIO_LIMIT = 44 + 32000 * 10;
    private final ExecutorService workers = Executors.newFixedThreadPool(4);
    private final Map<String, CloudHttp.Cancellation> voiceRequests = new ConcurrentHashMap<>();
    private final Object loginLock = new Object();
    private volatile MusicSession session;
    private Login login;
    private NeteaseTransport netease;
    private PrivateSettings settings;

    private record MusicSession(String account, String uid, JSONObject cookie) {}

    private static class Login {
        final long deadline = android.os.SystemClock.elapsedRealtime() + 300000;
        String key;
        boolean polling;
    }

    @Override
    public void load() {
        settings = new PrivateSettings(getContext());
        var preferences = getContext().getSharedPreferences("online-device", 0);
        String id = preferences.getString("device", "");
        if (id.isEmpty()) {
            id = UUID.randomUUID().toString().replace("-", "");
            preferences.edit().putString("device", id).apply();
        }
        netease = new NeteaseTransport(id);
        try {
            JSONObject saved = new JSONObject(settings.read(SESSION));
            JSONObject cookie = saved.getJSONObject("cookie");
            String uid = saved.getString("uid");
            if (validToken(cookie.optString("MUSIC_U")) && uid.matches("[0-9]{1,19}")) {
                session = new MusicSession(saved.getString("account"), uid, cookie);
            }
        } catch (org.json.JSONException ignored) { /* New installs start signed out. */ }
    }

    @FunctionalInterface
    private interface Work { JSObject run() throws Exception; }

    private void execute(PluginCall call, String fallback, Work action) {
        workers.execute(() -> {
            try {
                call.resolve(action.run());
            } catch (IllegalArgumentException error) {
                call.resolve(error("invalid"));
            } catch (SocketTimeoutException error) {
                call.resolve(error("timeout"));
            } catch (Exception error) {
                call.resolve(error(fallback));
            }
        });
    }

    private static JSObject error(String error) { return new JSObject().put("error", error); }
    private static JSObject state(String state) { return new JSObject().put("state", state); }

    @PluginMethod
    public void status(PluginCall call) {
        MusicSession current = session;
        call.resolve(current == null ? new JSObject() : new JSObject().put("account", current.account()).put("uid", current.uid()));
    }

    @PluginMethod
    public void begin(PluginCall call) {
        Login current = new Login();
        synchronized (loginLock) { login = current; }
        execute(call, "unavailable", () -> {
            String key = netease.qrKey().body().optString("unikey");
            if (!validToken(key)) return error("unavailable");
            String image = qrImage("https://music.163.com/login?codekey=" + Uri.encode(key));
            synchronized (loginLock) {
                if (login != current) return error("unavailable");
                current.key = key;
            }
            return new JSObject().put("image", image);
        });
    }

    @PluginMethod
    public void poll(PluginCall call) {
        Login current;
        synchronized (loginLock) {
            current = login;
            if (current == null || current.key == null || android.os.SystemClock.elapsedRealtime() >= current.deadline) {
                call.resolve(state("expired"));
                return;
            }
            if (current.polling) {
                call.resolve(state("waiting"));
                return;
            }
            current.polling = true;
        }
        execute(call, "unavailable", () -> {
            try {
                CloudHttp.Response response = netease.qrPoll(current.key);
                return switch (response.body().optInt("code")) {
                    case 800 -> state("expired");
                    case 801 -> state("waiting");
                    case 802 -> state("confirm");
                    case 803 -> finishLogin(current, response);
                    default -> error("unavailable");
                };
            } finally {
                synchronized (loginLock) { current.polling = false; }
            }
        });
    }

    private JSObject finishLogin(Login current, CloudHttp.Response response) throws Exception {
        JSONObject cookie = new JSONObject();
        for (String header : response.cookies()) {
            String[] parts = header.split(";", 2)[0].trim().split("=", 2);
            if (parts.length == 2 && ("MUSIC_U".equals(parts[0]) || "__csrf".equals(parts[0])) && validToken(parts[1])) {
                cookie.put(parts[0], parts[1]);
            }
        }
        if (!cookie.has("MUSIC_U")) return error("unavailable");
        JSONObject body = netease.account(cookie);
        JSONObject profile = body.optJSONObject("profile");
        if (profile == null) return error("unavailable");
        String account = profile.optString("nickname");
        String uid = profile.optString("userId");
        if (account.trim().isEmpty() || !uid.matches("[0-9]{1,19}")) return error("unavailable");
        synchronized (loginLock) {
            if (login != current) return state("expired");
            settings.write(SESSION, new JSONObject().put("account", account).put("uid", uid).put("cookie", cookie).toString());
            session = new MusicSession(account, uid, cookie);
            login = null;
        }
        return state("signed-in").put("account", account).put("uid", uid);
    }

    @PluginMethod
    public void cancelLogin(PluginCall call) {
        synchronized (loginLock) { login = null; }
        call.resolve();
    }

    @PluginMethod
    public void logout(PluginCall call) {
        execute(call, "storage", () -> {
            synchronized (loginLock) {
                login = null;
                settings.write(SESSION, "");
                session = null;
            }
            cancelAllVoice();
            return new JSObject();
        });
    }

    @PluginMethod
    public void catalog(PluginCall call) {
        MusicSession current = session;
        if (current == null) { call.resolve(error("login-required")); return; }
        JSObject args = call.getObject("args", new JSObject());
        String method = call.getString("method", "");
        execute(call, "unavailable", () -> {
            JSONObject body = netease.catalog(method, args, current.cookie(), current.uid(), null);
            synchronized (loginLock) {
                if (current != session) return error("login-required");
                if (body.optInt("code") == 301) {
                    session = null;
                    settings.write(SESSION, "");
                    return error("login-required");
                }
            }
            return body.optInt("code") == 200 ? new JSObject().put("body", body) : error("unavailable");
        });
    }

    @PluginMethod
    public void expandLink(PluginCall call) {
        execute(call, "unavailable", () -> {
            String value = call.getString("url", "");
            if (value.length() > 1000) return error("invalid");
            URL url = new URL(value);
            if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getPort() != -1 ||
                (!"163cn.tv".equals(url.getHost()) && !"y.music.163.com".equals(url.getHost()))) return error("invalid");
            CloudHttp.Response response = CloudHttp.request(url, Collections.emptyMap(), null, null);
            return new JSObject().put("status", response.status()).put("location", response.location());
        });
    }

    @PluginMethod
    public void keyStatus(PluginCall call) {
        execute(call, "storage", () -> configured(!settings.read(KEY).isEmpty()));
    }

    @PluginMethod
    public void saveKey(PluginCall call) {
        String key = call.getString("key", "").trim();
        if (!key.matches("sk-[a-zA-Z0-9_-]{10,200}")) { call.resolve(error("invalid-key")); return; }
        execute(call, "storage", () -> {
            settings.write(KEY, key);
            cancelAllVoice();
            return configured(true);
        });
    }

    @PluginMethod
    public void clearKey(PluginCall call) {
        execute(call, "storage", () -> {
            settings.write(KEY, "");
            cancelAllVoice();
            return configured(false);
        });
    }

    @PluginMethod
    public void transcribe(PluginCall call) {
        String audio = call.getString("audio", "");
        if (audio.length() > ((AUDIO_LIMIT + 2) / 3) * 4) { call.resolve(error("invalid-audio")); return; }
        voice(call, (key, token) -> {
            byte[] bytes = Base64.decode(audio, Base64.NO_WRAP);
            if (!validAudio(bytes)) return error("invalid-audio");
            String boundary = "nodradio-" + UUID.randomUUID();
            ByteArrayOutputStream multipart = new ByteArrayOutputStream();
            multipart.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n" +
                "FunAudioLLM/SenseVoiceSmall\r\n--" + boundary +
                "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"request.wav\"\r\n" +
                "Content-Type: audio/wav\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            multipart.write(bytes);
            multipart.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            CloudHttp.Response response = siliconFlow("audio/transcriptions", key, "multipart/form-data; boundary=" + boundary,
                multipart.toByteArray(), token);
            JSObject problem = providerError(response);
            return problem == null ? new JSObject().put("text", response.body().optString("text")) : problem;
        });
    }

    @PluginMethod
    public void interpret(PluginCall call) {
        JSObject input = call.getObject("payload");
        voice(call, (key, token) -> {
            if (input == null) return error("invalid");
            JSONArray messages = input.optJSONArray("messages");
            if (messages == null || messages.length() != 2) return error("invalid");
            String system = messages.getJSONObject(0).optString("content");
            String user = messages.getJSONObject(1).optString("content");
            if (system.isEmpty() || system.length() > 2500 || user.isEmpty() || user.length() > 160) return error("invalid");
            JSONObject payload = new JSONObject().put("model", MODEL).put("enable_thinking", false)
                .put("max_tokens", 120).put("temperature", 0.1).put("response_format", new JSONObject().put("type", "json_object"))
                .put("messages", new JSONArray().put(new JSONObject().put("role", "system").put("content", system))
                    .put(new JSONObject().put("role", "user").put("content", user)));
            CloudHttp.Response response = siliconFlow("chat/completions", key, "application/json",
                payload.toString().getBytes(StandardCharsets.UTF_8), token);
            JSObject problem = providerError(response);
            if (problem != null) return problem;
            JSONArray choices = response.body().optJSONArray("choices");
            JSONObject choice = choices == null ? null : choices.optJSONObject(0);
            JSONObject message = choice == null ? null : choice.optJSONObject("message");
            return new JSObject().put("content", message == null ? "" : message.optString("content"));
        });
    }

    @FunctionalInterface
    private interface VoiceWork { JSObject run(String key, CloudHttp.Cancellation token) throws Exception; }

    private void voice(PluginCall call, VoiceWork action) {
        String id = call.getString("id", "");
        if (!id.matches("[a-f0-9-]{36}")) { call.resolve(error("invalid")); return; }
        CloudHttp.Cancellation token = new CloudHttp.Cancellation();
        if (voiceRequests.putIfAbsent(id, token) != null) { call.resolve(error("busy")); return; }
        execute(call, "provider", () -> {
            try {
                String key = settings.read(KEY);
                if (key.isEmpty()) return error("not-configured");
                if (session == null) return error("login-required");
                return action.run(key, token);
            } finally {
                voiceRequests.remove(id, token);
            }
        });
    }

    @PluginMethod
    public void cancelVoice(PluginCall call) {
        CloudHttp.Cancellation token = voiceRequests.get(call.getString("id", ""));
        if (token != null) token.cancel();
        call.resolve();
    }

    private void cancelAllVoice() {
        for (CloudHttp.Cancellation token : voiceRequests.values()) token.cancel();
    }

    @Override
    protected void handleOnDestroy() {
        cancelAllVoice();
        workers.shutdownNow();
    }

    private static JSObject configured(boolean value) { return new JSObject().put("configured", value); }
    private static boolean validToken(String value) { return value.matches("[A-Za-z0-9_~.%+/-]{1,2048}"); }

    private static boolean validAudio(byte[] bytes) {
        if (bytes.length < 8044 || bytes.length > AUDIO_LIMIT) return false;
        ByteBuffer wav = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        return "RIFF".equals(new String(bytes, 0, 4, StandardCharsets.US_ASCII)) &&
            "WAVEfmt ".equals(new String(bytes, 8, 8, StandardCharsets.US_ASCII)) &&
            "data".equals(new String(bytes, 36, 4, StandardCharsets.US_ASCII)) &&
            wav.getInt(4) == bytes.length - 8 && wav.getInt(16) == 16 && wav.getShort(20) == 1 &&
            wav.getShort(22) == 1 && wav.getInt(24) == 16000 && wav.getShort(34) == 16 &&
            wav.getInt(40) == bytes.length - 44;
    }

    private static CloudHttp.Response siliconFlow(String route, String key, String type, byte[] data,
        CloudHttp.Cancellation token) throws Exception {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Authorization", "Bearer " + key);
        headers.put("Content-Type", type);
        return CloudHttp.request(new URL(PROVIDER + route), headers, data, token);
    }

    private static JSObject providerError(CloudHttp.Response response) {
        int code = response.status();
        if (code >= 200 && code < 300) return null;
        return switch (code) {
            case 401, 403 -> error("key-rejected");
            case 402, 429 -> error("quota");
            default -> error("provider");
        };
    }

    private static String qrImage(String text) throws Exception {
        var pixels = new QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 320, 320);
        int[] colors = new int[320 * 320];
        for (int y = 0; y < 320; y++) {
            for (int x = 0; x < 320; x++) colors[y * 320 + x] = pixels.get(x, y) ? Color.BLACK : Color.WHITE;
        }
        Bitmap image = Bitmap.createBitmap(colors, 320, 320, Bitmap.Config.ARGB_8888);
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            image.compress(Bitmap.CompressFormat.PNG, 100, bytes);
            return "data:image/png;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
        } finally {
            image.recycle();
        }
    }
}
