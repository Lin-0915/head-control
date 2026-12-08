package org.nodradio.player;

import android.util.Base64;
import java.math.BigInteger;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

// Wire formats used by the NetEase compatibility client pinned in the desktop app.
final class NeteaseTransport {
    private static final String EAPI = "https://interfacepc.music.163.com/eapi";
    private static final String WEAPI = "https://music.163.com/weapi";
    private static final String SEPARATOR = "-36cd479b6b5-";
    private static final String WEB_PUBLIC_KEY =
        "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB";
    private static final String ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    private final SecureRandom random = new SecureRandom();
    private final String deviceId;

    NeteaseTransport(String deviceId) { this.deviceId = deviceId; }

    CloudHttp.Response qrKey() throws Exception {
        return send("/login/qrcode/unikey", new JSONObject().put("type", 3), null, false, null);
    }

    CloudHttp.Response qrPoll(String key) throws Exception {
        return send("/login/qrcode/client/login", new JSONObject().put("type", 3).put("key", key), null, false, null);
    }

    JSONObject account(JSONObject cookie) throws Exception {
        return send("/nuser/account/get", new JSONObject(), cookie, true, null).body();
    }

    JSONObject catalog(String method, JSONObject args, JSONObject cookie, String uid, CloudHttp.Cancellation token)
        throws Exception {
        String path;
        boolean web = false;
        JSONObject data = new JSONObject();
        switch (method) {
            case "cloudsearch" -> {
                String keywords = args.optString("keywords").trim();
                int type = args.optInt("type");
                if (keywords.isEmpty() || keywords.length() > 80 ||
                    (type != 1 && type != 10 && type != 100 && type != 1000)) throw new IllegalArgumentException();
                path = "/cloudsearch/pc";
                data.put("s", keywords).put("type", type).put("limit", bounded(args, "limit", 1, 30))
                    .put("offset", 0).put("total", true);
            }
            case "song_url" -> {
                path = "/song/enhance/player/url";
                data.put("ids", new JSONArray().put(id(args, "id")).toString()).put("br", 128000);
            }
            case "playlist_detail" -> {
                path = "/v6/playlist/detail";
                data.put("id", id(args, "id")).put("n", 100).put("s", 8);
            }
            case "song_detail" -> {
                path = "/v3/song/detail";
                web = true;
                String[] ids = args.optString("ids").split(",", -1);
                if (ids.length > 100) throw new IllegalArgumentException();
                JSONArray rows = new JSONArray();
                for (String id : ids) rows.put(new JSONObject().put("id", Long.parseLong(validId(id))));
                data.put("c", rows.toString());
            }
            case "user_playlist" -> {
                path = "/user/playlist";
                web = true;
                data.put("uid", uid).put("limit", bounded(args, "limit", 1, 100))
                    .put("offset", bounded(args, "offset", 0, 100000)).put("includeVideo", true);
            }
            case "artist_album" -> {
                path = "/artist/albums/" + id(args, "id");
                web = true;
                data.put("limit", bounded(args, "limit", 1, 30)).put("offset", 0).put("total", true);
            }
            case "album" -> {
                path = "/v1/album/" + id(args, "id");
                web = true;
            }
            case "playlist_subscribe" -> {
                path = "/playlist/" + (bounded(args, "t", 1, 2) == 1 ? "subscribe" : "unsubscribe");
                web = true;
                data.put("id", id(args, "id"));
            }
            default -> throw new IllegalArgumentException();
        }
        return send(path, data, cookie, web, token).body();
    }

    private static int bounded(JSONObject args, String field, int min, int max) {
        int value = args.optInt(field, -1);
        if (value < min || value > max) throw new IllegalArgumentException();
        return value;
    }

    private static String id(JSONObject args, String field) { return validId(args.optString(field)); }

    private static String validId(String id) {
        if (!id.matches("[0-9]{1,19}")) throw new IllegalArgumentException();
        return id;
    }

    private CloudHttp.Response send(String path, JSONObject data, JSONObject account, boolean web,
        CloudHttp.Cancellation token) throws Exception {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Content-Type", "application/x-www-form-urlencoded");
        headers.put("User-Agent", "NodRadio/2.0 Android");
        data.put("e_r", false);
        String music = account == null ? "" : account.optString("MUSIC_U");
        String csrf = account == null ? "" : account.optString("__csrf");
        String form;
        if (web) {
            headers.put("Referer", "https://music.163.com/");
            headers.put("Cookie", "os=pc; MUSIC_U=" + music + "; __csrf=" + csrf);
            data.put("csrf_token", csrf);
            form = webForm(data.toString());
        } else {
            JSONObject header = new JSONObject().put("os", "pc").put("osver", "Microsoft-Windows-10-Professional-build-19045-64bit")
                .put("appver", "3.1.17.204416").put("versioncode", "140").put("channel", "netease")
                .put("deviceId", deviceId).put("requestId", Long.toString(System.currentTimeMillis()) + (1000 + random.nextInt(9000)))
                .put("__csrf", csrf);
            if (!music.isEmpty()) header.put("MUSIC_U", music);
            StringBuilder cookies = new StringBuilder();
            java.util.Iterator<String> keys = header.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if (cookies.length() > 0) cookies.append("; ");
                cookies.append(key).append('=').append(header.getString(key));
            }
            headers.put("Cookie", cookies.toString());
            data.put("header", header);
            String apiPath = "/api" + path;
            String json = data.toString();
            String checksum = hex(MessageDigest.getInstance("MD5").digest(bytes("nobody" + apiPath + "use" + json + "md5forencrypt")));
            form = "params=" + hex(encrypt(apiPath + SEPARATOR + json + SEPARATOR + checksum, "e82ckenh8dichen8", false))
                .toUpperCase(Locale.ROOT);
        }
        return CloudHttp.request(new URL((web ? WEAPI : EAPI) + path), headers, bytes(form), token);
    }

    private String webForm(String json) throws Exception {
        StringBuilder secret = new StringBuilder(16);
        for (int i = 0; i < 16; i++) secret.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        String first = Base64.encodeToString(encrypt(json, "0CoJUm6Qyw8W8jud", true), Base64.NO_WRAP);
        String params = Base64.encodeToString(encrypt(first, secret.toString(), true), Base64.NO_WRAP);
        RSAPublicKey rsa = (RSAPublicKey) KeyFactory.getInstance("RSA").generatePublic(
            new X509EncodedKeySpec(Base64.decode(WEB_PUBLIC_KEY, Base64.NO_WRAP)));
        BigInteger reversed = new BigInteger(1, bytes(secret.reverse().toString()));
        String encrypted = reversed.modPow(rsa.getPublicExponent(), rsa.getModulus()).toString(16);
        return "params=" + java.net.URLEncoder.encode(params, "UTF-8") +
            "&encSecKey=" + String.format(Locale.ROOT, "%256s", encrypted).replace(' ', '0');
    }

    private static byte[] encrypt(String value, String key, boolean cbc) throws Exception {
        Cipher cipher = Cipher.getInstance(cbc ? "AES/CBC/PKCS5Padding" : "AES/ECB/PKCS5Padding");
        SecretKeySpec secret = new SecretKeySpec(bytes(key), "AES");
        if (cbc) cipher.init(Cipher.ENCRYPT_MODE, secret, new IvParameterSpec(bytes("0102030405060708")));
        else cipher.init(Cipher.ENCRYPT_MODE, secret);
        return cipher.doFinal(bytes(value));
    }

    private static String hex(byte[] bytes) {
        StringBuilder hex = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) {
            hex.append(Character.forDigit((value & 255) >> 4, 16)).append(Character.forDigit(value & 15, 16));
        }
        return hex.toString();
    }

    private static byte[] bytes(String value) { return value.getBytes(StandardCharsets.UTF_8); }
}
