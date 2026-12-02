package com.whale7777.timetable;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.provider.Telephony;
import android.telecom.TelecomManager;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 기기 소유자 모드: 잠금 시간에 허용하지 않은 앱을 '일시 정지'시킨다.
 * 정지된 앱은 홈 화면에서 아이콘이 회색이 되고, 누르면 시스템이 "사용할 수 없음" 창을 띄운다 (패밀리 링크와 같은 방식).
 * 잠금이 끝나면 정지했던 앱을 그대로 풀어 준다. 이 앱을 기기 소유자로 지정하지 않았으면 아무것도 안 한다.
 */
final class OwnerMode {
    private OwnerMode() { }

    static ComponentName admin(Context c) { return new ComponentName(c, AdminReceiver.class); }

    static DevicePolicyManager dpm(Context c) { return (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE); }

    static boolean isOwner(Context c) {
        try { return dpm(c).isDeviceOwnerApp(c.getPackageName()); } catch (Exception e) { return false; }
    }

    /** 절대 정지하지 않는 앱: 이 앱·홈 화면·전화·메시지·키보드·설정·허용 앱 */
    private static Set<String> keep(Context c) {
        Set<String> s = new HashSet<>(StudyLockService.BASE_ALLOW);
        s.addAll(LockStore.allowApps(c));
        s.add(c.getPackageName());
        s.addAll(Arrays.asList("com.android.settings", "com.samsung.android.settings", "com.android.vending",
                "com.google.android.gms", "com.android.systemui"));
        PackageManager pm = c.getPackageManager();
        try {
            Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            for (ResolveInfo r : pm.queryIntentActivities(home, 0)) s.add(r.activityInfo.packageName);
        } catch (Exception ignored) { }
        try {
            TelecomManager tm = (TelecomManager) c.getSystemService(Context.TELECOM_SERVICE);
            if (tm != null && tm.getDefaultDialerPackage() != null) s.add(tm.getDefaultDialerPackage());
        } catch (Exception ignored) { }
        try { String sms = Telephony.Sms.getDefaultSmsPackage(c); if (sms != null) s.add(sms); } catch (Exception ignored) { }
        try {
            InputMethodManager imm = (InputMethodManager) c.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) for (InputMethodInfo i : imm.getEnabledInputMethodList()) s.add(i.getPackageName());
        } catch (Exception ignored) { }
        return s;
    }

    /** 지금 상태(잠금 시간인지, 허용 앱 목록)에 맞게 정지/해제. force면 바뀐 게 없어도 다시 맞춤 */
    static synchronized void sync(Context c, boolean force) {
        if (!isOwner(c)) return;
        boolean want = LockStore.lockedUntil(c) > 0;
        int ver = LockStore.prefs(c).getInt("allowVer", 0);
        boolean on = LockStore.prefs(c).getBoolean("susOn", false);
        int onVer = LockStore.prefs(c).getInt("susVer", -1);
        if (!force && want == on && (!want || ver == onVer)) return;

        DevicePolicyManager d = dpm(c);
        ComponentName a = admin(c);
        Set<String> prev = load(c);
        try {
            if (want) {
                try { d.setShortSupportMessage(a, "공부 시간이야. 교시표에서 잠깐 해제할 수 있어"); } catch (Exception ignored) { }
                Set<String> k = keep(c), target = new HashSet<>();
                Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
                for (ResolveInfo r : c.getPackageManager().queryIntentActivities(launcher, 0)) {
                    String p = r.activityInfo.packageName;
                    if (!k.contains(p)) target.add(p);
                }
                // 허용으로 바뀐 앱은 풀고, 막을 앱은 정지
                List<String> release = new ArrayList<>();
                for (String p : prev) if (!target.contains(p)) release.add(p);
                if (!release.isEmpty()) d.setPackagesSuspended(a, release.toArray(new String[0]), false);
                String[] failed = d.setPackagesSuspended(a, target.toArray(new String[0]), true);
                if (failed != null) target.removeAll(Arrays.asList(failed));
                save(c, target);
            } else if (!prev.isEmpty()) {
                d.setPackagesSuspended(a, prev.toArray(new String[0]), false);
                save(c, new HashSet<>());
            }
            // 잠금을 켜 둔 동안에는 교시표 앱을 지울 수 없게
            d.setUninstallBlocked(a, c.getPackageName(), LockStore.enabled(c));
        } catch (Exception ignored) { }
        LockStore.prefs(c).edit().putBoolean("susOn", want).putInt("susVer", ver).apply();
    }

    /** 정지 전부 풀고 기기 소유자 내려놓기 (이후엔 앱을 지울 수 있음) */
    static synchronized void release(Context c) {
        if (!isOwner(c)) return;
        DevicePolicyManager d = dpm(c);
        ComponentName a = admin(c);
        try {
            Set<String> prev = load(c);
            if (!prev.isEmpty()) d.setPackagesSuspended(a, prev.toArray(new String[0]), false);
            save(c, new HashSet<>());
            d.setUninstallBlocked(a, c.getPackageName(), false);
        } catch (Exception ignored) { }
        try { d.clearDeviceOwnerApp(c.getPackageName()); } catch (Exception ignored) { }
        LockStore.prefs(c).edit().putBoolean("susOn", false).apply();
    }

    private static Set<String> load(Context c) {
        Set<String> s = new HashSet<>();
        try {
            JSONArray arr = new JSONArray(LockStore.prefs(c).getString("suspended", "[]"));
            for (int i = 0; i < arr.length(); i++) s.add(arr.getString(i));
        } catch (Exception ignored) { }
        return s;
    }

    private static void save(Context c, Set<String> s) {
        LockStore.prefs(c).edit().putString("suspended", new JSONArray(s).toString()).apply();
    }
}
