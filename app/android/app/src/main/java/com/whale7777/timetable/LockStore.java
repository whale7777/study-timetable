package com.whale7777.timetable;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

/** 공부 잠금 상태 저장 (앱이 꺼져 있어도 접근성 서비스가 읽는다) */
final class LockStore {
    private static final String PREFS = "tt_lock";

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context c) { return prefs(c).getBoolean("enabled", false); }

    static void setEnabled(Context c, boolean on) {
        prefs(c).edit().putBoolean("enabled", on).putLong("unlockedUntil", 0).apply();
    }

    static void setWindows(Context c, String json) { prefs(c).edit().putString("windows", json).apply(); }

    static void setUnlockedUntil(Context c, long ms) { prefs(c).edit().putLong("unlockedUntil", ms).apply(); }

    /** 지금 잠겨 있어야 하면 잠금이 끝나는 시각(ms), 아니면 0 */
    static long lockedUntil(Context c) {
        SharedPreferences p = prefs(c);
        if (!p.getBoolean("enabled", false)) return 0;
        long now = System.currentTimeMillis();
        if (now < p.getLong("unlockedUntil", 0)) return 0;
        try {
            JSONArray arr = new JSONArray(p.getString("windows", "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject w = arr.getJSONObject(i);
                long s = w.getLong("s"), e = w.getLong("e");
                if (now >= s && now < e) return e;
            }
        } catch (Exception ignored) { }
        return 0;
    }

    /** 지금 잠금 중인 교시 이름 */
    static String currentLabel(Context c) {
        long now = System.currentTimeMillis();
        try {
            JSONArray arr = new JSONArray(prefs(c).getString("windows", "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject w = arr.getJSONObject(i);
                if (now >= w.getLong("s") && now < w.getLong("e")) return w.optString("t", "");
            }
        } catch (Exception ignored) { }
        return "";
    }
}
