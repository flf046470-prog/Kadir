package com.fiorematch.quest;

import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

final class MembershipServer {
    // Only the numeric public app ID is fetched. The APK is pinned to the publisher's HTTPS origin.
    static String publicAppId() {
        HttpsURLConnection connection = null;
        try {
            connection = (HttpsURLConnection) new URL(BuildConfig.SITE_ORIGIN + "/api/billing/meta/config").openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestProperty("Accept", "application/json");
            if (connection.getResponseCode() != 200) throw new IOException();
            String id = readJson(connection).getString("appId");
            if (!id.matches("[1-9][0-9]{0,23}")) throw new IOException();
            return id;
        } catch (IOException | org.json.JSONException ex) {
            throw new IllegalStateException("server_config");
        } finally { if (connection != null) connection.disconnect(); }
    }
    private static JSONObject readJson(HttpsURLConnection connection) throws IOException, org.json.JSONException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (InputStream in = connection.getInputStream()) {
            byte[] part = new byte[1024];
            int n;
            while ((n = in.read(part)) != -1) {
                if (bytes.size() + n > 16000) throw new IOException("Invalid response");
                bytes.write(part, 0, n);
            }
        }
        return new JSONObject(bytes.toString("UTF-8"));
    }
    static JSONObject sync(HorizonStore.Proof proof, String action, String cookie) {
        HttpsURLConnection connection = null;
        try {
            String path = action.equals("vr") ? "/api/vr/device" : "/api/billing/meta";
            connection = (HttpsURLConnection) new URL(BuildConfig.SITE_ORIGIN + path).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(20000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cookie", cookie);
            byte[] body = new JSONObject().put("ownerId", proof.owner).put("nonce", proof.nonce)
                .put("action", action).toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = connection.getOutputStream()) { out.write(body); }
            int status = connection.getResponseCode();
            if (status == 401) throw new IllegalStateException("sign_in");
            if (status == 409) throw new IllegalStateException("account_conflict");
            if (status != 200) throw new IllegalStateException("verification_unavailable");
            JSONObject answer = readJson(connection);
            if (action.equals("vr") && answer.optBoolean("ok")) return answer;
            for (String key : new String[]{"tier", "memberTier"}) {
                String tier = answer.getString(key);
                if (!tier.equals("free") && !tier.equals("plus") && !tier.equals("vip")) throw new IOException("Invalid tier");
            }
            return answer;
        } catch (IOException | org.json.JSONException ex) {
            throw new IllegalStateException("verification_unavailable");
        } finally { if (connection != null) connection.disconnect(); }
    }
}
