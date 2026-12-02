package com.whale7777.timetable;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** 공부 잠금 상태 저장 (앱이 꺼져 있어도 접근성 서비스가 읽는다) */
final class LockStore {
    private static final String PREFS = "tt_lock";

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context c) { return prefs(c).getBoolean("enabled", false); }

    static void setEnabled(Context c, boolean on) {
        prefs(c).edit().putBoolean("enabled", on).putLong("unlockedUntil", 0).putLong("quickUntil", 0).apply();
    }

    static void setWindows(Context c, String json) { prefs(c).edit().putString("windows", json).apply(); }

    /** 해제 코드로 이번 교시를 통째로 풀 때 */
    static void setUnlockedUntil(Context c, long ms) { prefs(c).edit().putLong("unlockedUntil", ms).apply(); }

    /** 지금 잠금 시간인지 (잠깐 해제·코드 해제와 상관없이) → 끝나는 시각, 아니면 0 */
    static long windowEnd(Context c) {
        SharedPreferences p = prefs(c);
        if (!p.getBoolean("enabled", false)) return 0;
        long now = System.currentTimeMillis();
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

    /* ---------- 부모님 원격 조종 ---------- */
    static String deviceKey(Context c) {
        String k = prefs(c).getString("deviceKey", null);
        if (k == null) {
            byte[] b = new byte[24];
            new java.security.SecureRandom().nextBytes(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : b) sb.append(String.format("%02x", x));
            k = sb.toString();
            prefs(c).edit().putString("deviceKey", k).apply();
        }
        return k;
    }
    static void setRemote(Context c, String mode, long until) {
        prefs(c).edit().putString("remoteMode", mode).putLong("remoteUntil", until).apply();
    }
    /** 지금 걸려 있는 부모님 명령: none | lock | total | unlock */
    static String remoteMode(Context c) {
        SharedPreferences p = prefs(c);
        if (p.getLong("remoteUntil", 0) <= System.currentTimeMillis()) return "none";
        return p.getString("remoteMode", "none");
    }
    static long remoteUntil(Context c) { return prefs(c).getLong("remoteUntil", 0); }
    static boolean remoteLock(Context c) { String m = remoteMode(c); return m.equals("lock") || m.equals("total"); }
    static boolean total(Context c) { return remoteMode(c).equals("total"); }

    /** 지금 실제로 막아야 하면 잠금이 끝나는 시각(ms), 아니면 0 */
    static long lockedUntil(Context c) {
        // 부모님 명령이 시간표보다 먼저 (잠깐 해제·해제 코드로도 못 풂)
        String rm = remoteMode(c);
        if (rm.equals("lock") || rm.equals("total")) return remoteUntil(c);
        if (rm.equals("unlock")) return 0;
        long end = windowEnd(c);
        if (end == 0) return 0;
        long now = System.currentTimeMillis();
        SharedPreferences p = prefs(c);
        if (now < p.getLong("unlockedUntil", 0)) return 0;
        if (now < p.getLong("quickUntil", 0)) return 0;
        return end;
    }

    /** 지금 잠금 중인 교시 이름 */
    static String currentLabel(Context c) {
        if (total(c)) return "완전 봉쇄";
        if (remoteLock(c)) return "부모님 잠금";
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

    /* ---------- 잠금 중 쓸 수 있는 앱 ---------- */
    static Set<String> allowApps(Context c) {
        Set<String> s = new HashSet<>();
        try {
            JSONArray a = new JSONArray(prefs(c).getString("allowApps", "[]"));
            for (int i = 0; i < a.length(); i++) s.add(a.getString(i));
        } catch (Exception ignored) { }
        return s;
    }

    static void setAllowApps(Context c, String json) {
        SharedPreferences p = prefs(c);
        p.edit().putString("allowApps", json).putInt("allowVer", p.getInt("allowVer", 0) + 1).apply();
    }

    /* ---------- 하루 잠깐 해제 시간 ---------- */
    // 하루는 새벽 3시에 바뀜 (교시표와 같은 기준)
    private static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.KOREA).format(new Date(System.currentTimeMillis() - 3 * 3600_000L));
    }

    static int allowanceMin(Context c) { return prefs(c).getInt("allowanceMin", 0); }

    static void setAllowanceMin(Context c, int min) { prefs(c).edit().putInt("allowanceMin", Math.max(0, Math.min(600, min))).apply(); }

    /** 오늘 쓴 시간 (ms). 날이 바뀌었으면 0 */
    static long usedMs(Context c) {
        SharedPreferences p = prefs(c);
        if (!today().equals(p.getString("usedDay", ""))) return 0;
        return p.getLong("usedMs", 0);
    }

    static long remainingMs(Context c) { return Math.max(0, allowanceMin(c) * 60_000L - usedMs(c)); }

    static long quickUntil(Context c) {
        long q = prefs(c).getLong("quickUntil", 0);
        return q > System.currentTimeMillis() ? q : 0;
    }

    static String usedDay(Context c) { return today(); }

    /** 다른 기기에서 쓴 오늘 해제 시간: 같은 날이면 더 많이 쓴 쪽으로 맞춤 */
    static synchronized void mergeUsage(Context c, String day, long ms) {
        if (day == null || !day.equals(today()) || ms <= usedMs(c)) return;
        prefs(c).edit().putString("usedDay", today()).putLong("usedMs", Math.min(ms, 600 * 60_000L)).apply();
    }

    /** 잠깐 해제할 시간(분) — 마지막으로 고른 값 */
    static int quickPick(Context c) { return prefs(c).getInt("quickPick", 5); }
    static void setQuickPick(Context c, int m) { prefs(c).edit().putInt("quickPick", Math.max(1, Math.min(600, m))).apply(); }

    /** 잠깐 해제: 남은 시간 안에서만. 성공하면 true */
    static synchronized boolean quickUnlock(Context c, int minutes) {
        if (remoteLock(c)) return false;
        long want = minutes * 60_000L;
        if (minutes <= 0 || want > remainingMs(c)) return false;
        SharedPreferences p = prefs(c);
        long now = System.currentTimeMillis();
        long end = windowEnd(c);
        // 잠금이 그 전에 끝나면 끝나는 데까지만 쓰고 그만큼만 깎음
        if (end > 0 && now + want > end) want = end - now;
        p.edit().putString("usedDay", today()).putLong("usedMs", usedMs(c) + want).putLong("quickUntil", now + want).apply();
        return true;
    }

    /** 잠깐 해제를 일찍 끝내면 안 쓴 시간은 돌려줌 */
    static synchronized void relock(Context c) {
        SharedPreferences p = prefs(c);
        long now = System.currentTimeMillis(), q = p.getLong("quickUntil", 0);
        if (q <= now) return;
        long refund = q - now;
        p.edit().putLong("usedMs", Math.max(0, usedMs(c) - refund)).putString("usedDay", today()).putLong("quickUntil", 0).apply();
    }
}
