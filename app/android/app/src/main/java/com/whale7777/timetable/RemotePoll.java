package com.whale7777.timetable;

import android.content.Context;
import android.os.Build;

import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 부모님 명령 받아오기: 잠금 서비스가 20초마다 부름. 로그인 없이 이 폰의 device key로 서버에 묻는다. */
final class RemotePoll {
    private RemotePoll() { }
    private static final String URL_RPC = "https://zzvmssovcmaovraebssk.supabase.co/rest/v1/rpc/tt_child_poll";
    private static final String KEY = "sb_publishable_OD5J8kRqcpV_ehz_xXaSmA_abKZSzFt";
    private static final ExecutorService ex = Executors.newSingleThreadExecutor();
    private static volatile long last = 0;
    private static volatile boolean busy = false;

    static void maybe(Context c, long everyMs) {
        long now = System.currentTimeMillis();
        if (busy || now - last < everyMs) return;
        last = now;
        busy = true;
        Context app = c.getApplicationContext();
        ex.execute(() -> { try { run(app); } catch (Exception ignored) { } finally { busy = false; } });
    }

    private static void run(Context c) throws Exception {
        if (!LockStore.prefs(c).getBoolean("deviceRegistered", false)) return;
        JSONObject state = new JSONObject();
        long lu = LockStore.lockedUntil(c);
        state.put("locked", lu > 0);
        state.put("lockedUntil", lu);
        state.put("label", LockStore.currentLabel(c));
        state.put("enabled", LockStore.enabled(c));
        state.put("service", StudyLockService.isOn(c));
        state.put("owner", OwnerMode.isOwner(c));
        state.put("allowanceMin", LockStore.allowanceMin(c));
        state.put("remainingMin", LockStore.remainingMs(c) / 60000);
        state.put("quickUntil", LockStore.quickUntil(c));
        state.put("model", Build.MODEL);
        JSONObject body = new JSONObject();
        body.put("p_device_key", LockStore.deviceKey(c));
        body.put("p_state", state);

        HttpURLConnection h = (HttpURLConnection) new URL(URL_RPC).openConnection();
        h.setConnectTimeout(8000); h.setReadTimeout(8000);
        h.setRequestMethod("POST");
        h.setRequestProperty("apikey", KEY);
        h.setRequestProperty("Content-Type", "application/json");
        h.setDoOutput(true);
        try (OutputStream o = h.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
        if (h.getResponseCode() != 200) { h.disconnect(); return; }
        String txt;
        try (InputStream in = h.getInputStream()) {
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096]; int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            txt = bo.toString("UTF-8");
        }
        h.disconnect();
        JSONObject r = new JSONObject(txt);
        if (!r.optBoolean("ok")) return;
        // 서버 시계 기준 → 이 폰 시계로
        long skew = System.currentTimeMillis() - r.optLong("now", System.currentTimeMillis());
        long until = r.optLong("until", 0);
        LockStore.setRemote(c, r.optString("mode", "none"), until > 0 ? until + skew : 0);
        LockStore.prefs(c).edit().putInt("parents", r.optInt("parents", 0)).apply();
        int seq = r.optInt("seq", 0);
        if (seq > LockStore.prefs(c).getInt("patchSeq", 0)) {
            JSONObject p = r.optJSONObject("patch");
            if (p != null) {
                if (p.has("enabled") && p.optBoolean("enabled") != LockStore.enabled(c)) LockStore.setEnabled(c, p.optBoolean("enabled"));
                if (p.has("allowanceMin")) LockStore.setAllowanceMin(c, p.optInt("allowanceMin"));
            }
            LockStore.prefs(c).edit().putInt("patchSeq", seq).apply();
        }
        OwnerMode.sync(c, false);
    }
}
