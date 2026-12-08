package org.nodradio.player;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class CloudHttp {
    static final class Cancellation {
        private HttpsURLConnection connection;
        private boolean cancelled;

        synchronized void bind(HttpsURLConnection open) throws IOException {
            if (cancelled) throw new IOException("cancelled");
            connection = open;
        }

        synchronized void cancel() {
            cancelled = true;
            if (connection != null) connection.disconnect();
        }
    }

    record Response(int status, JSONObject body, String location, List<String> cookies) {}

    static Response request(URL url, Map<String, String> headers, byte[] data, Cancellation cancellation)
        throws Exception {
        if (!"https".equals(url.getProtocol())) throw new IOException("HTTPS required");
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(7000);
        connection.setReadTimeout(12000);
        try {
            if (cancellation != null) cancellation.bind(connection);
            for (Map.Entry<String, String> header : headers.entrySet()) {
                connection.setRequestProperty(header.getKey(), header.getValue());
            }
            if (data != null) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(data.length);
                try (OutputStream stream = connection.getOutputStream()) { stream.write(data); }
            }
            int status = connection.getResponseCode();
            String location = connection.getHeaderField("Location");
            List<String> cookies = new java.util.ArrayList<>();
            for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
                if ("Set-Cookie".equalsIgnoreCase(entry.getKey())) cookies.addAll(entry.getValue());
            }
            JSONObject body = new JSONObject();
            if (data != null && (status < 300 || status >= 400)) {
                try (InputStream input = status < 400 ? connection.getInputStream() : connection.getErrorStream()) {
                    if (input != null) {
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                        byte[] buffer = new byte[8192];
                        for (int size; (size = input.read(buffer)) != -1;) {
                            if (bytes.size() + size > 8 * 1024 * 1024) throw new IOException("Response too large");
                            bytes.write(buffer, 0, size);
                        }
                        if (bytes.size() > 0) {
                            try { body = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8)); }
                            catch (org.json.JSONException error) { if (status < 400) throw error; }
                        }
                    }
                }
            }
            return new Response(status, body, location, cookies);
        } finally {
            connection.disconnect();
        }
    }
}
