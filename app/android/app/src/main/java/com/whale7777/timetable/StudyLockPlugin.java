package com.whale7777.timetable;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.provider.Settings;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** JS ↔ 공부 잠금 서비스 연결 */
@CapacitorPlugin(name = "StudyLock")
public class StudyLockPlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        OwnerMode.sync(getContext(), false);
        JSObject r = new JSObject();
        r.put("serviceOn", StudyLockService.isOn(getContext()));
        r.put("enabled", LockStore.enabled(getContext()));
        r.put("lockedUntil", LockStore.lockedUntil(getContext()));
        r.put("windowEnd", LockStore.windowEnd(getContext()));
        r.put("quickUntil", LockStore.quickUntil(getContext()));
        r.put("label", LockStore.currentLabel(getContext()));
        r.put("allowanceMin", LockStore.allowanceMin(getContext()));
        r.put("remainingMs", LockStore.remainingMs(getContext()));
        r.put("owner", OwnerMode.isOwner(getContext()));
        r.put("usedMs", LockStore.usedMs(getContext()));
        r.put("remoteMode", LockStore.remoteMode(getContext()));
        r.put("remoteUntil", LockStore.remoteUntil(getContext()));
        r.put("parents", LockStore.prefs(getContext()).getInt("parents", 0));
        r.put("usedDay", LockStore.usedDay(getContext()));
        JSArray apps = new JSArray();
        for (String p : LockStore.allowApps(getContext())) apps.put(p);
        r.put("allowApps", apps);
        call.resolve(r);
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        LockStore.setEnabled(getContext(), Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        OwnerMode.sync(getContext(), true);
        call.resolve();
    }

    /** windows: JSON 문자열 [{s:시작ms, e:끝ms, t:"과목"}] */
    @PluginMethod
    public void setWindows(PluginCall call) {
        LockStore.setWindows(getContext(), call.getString("windows", "[]"));
        OwnerMode.sync(getContext(), false);
        call.resolve();
    }

    @PluginMethod
    public void setUnlockedUntil(PluginCall call) {
        Long until = call.getLong("until", 0L);
        LockStore.setUnlockedUntil(getContext(), until == null ? 0 : until);
        OwnerMode.sync(getContext(), false);
        call.resolve();
    }

    /* ---------- 하루 잠깐 해제 ---------- */
    @PluginMethod
    public void setAllowance(PluginCall call) {
        Integer m = call.getInt("minutes", 0);
        LockStore.setAllowanceMin(getContext(), m == null ? 0 : m);
        OwnerMode.sync(getContext(), false);
        call.resolve();
    }

    @PluginMethod
    public void quickUnlock(PluginCall call) {
        Integer m = call.getInt("minutes", 0);
        boolean ok = LockStore.quickUnlock(getContext(), m == null ? 0 : m);
        JSObject r = new JSObject();
        r.put("ok", ok);
        r.put("remainingMs", LockStore.remainingMs(getContext()));
        r.put("owner", OwnerMode.isOwner(getContext()));
        r.put("quickUntil", LockStore.quickUntil(getContext()));
        OwnerMode.sync(getContext(), false);
        call.resolve(r);
    }

    /** 상태 표시줄 아이콘 색: light=true면 밝은 화면용(어두운 아이콘) */
    @PluginMethod
    public void statusBar(PluginCall call) {
        boolean light = Boolean.TRUE.equals(call.getBoolean("light", true));
        getActivity().runOnUiThread(() -> {
            try {
                android.view.Window w = getActivity().getWindow();
                androidx.core.view.WindowCompat.getInsetsController(w, w.getDecorView()).setAppearanceLightStatusBars(light);
            } catch (Exception ignored) { }
            call.resolve();
        });
    }

    @PluginMethod
    public void quickPick(PluginCall call) {
        Integer m = call.getInt("minutes", 0);
        if (m != null && m > 0) LockStore.setQuickPick(getContext(), m);
        JSObject r = new JSObject();
        r.put("minutes", LockStore.quickPick(getContext()));
        call.resolve(r);
    }

    /** 부모님 연결용: 이 폰 키 (서버엔 해시만) */
    @PluginMethod
    public void deviceKey(PluginCall call) {
        JSObject r = new JSObject();
        r.put("key", LockStore.deviceKey(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void deviceRegistered(PluginCall call) {
        LockStore.prefs(getContext()).edit().putBoolean("deviceRegistered", true).apply();
        RemotePoll.maybe(getContext(), 0);
        call.resolve();
    }

    @PluginMethod
    public void pollNow(PluginCall call) {
        RemotePoll.maybe(getContext(), 3000);
        call.resolve();
    }

    @PluginMethod
    public void mergeUsage(PluginCall call) {
        Long ms = call.getLong("ms", 0L);
        LockStore.mergeUsage(getContext(), call.getString("day", ""), ms == null ? 0 : ms);
        OwnerMode.sync(getContext(), false);
        call.resolve();
    }

    /** 기기 소유자 내려놓기 (JS에서 잠금 켜져 있으면 해제 코드 확인 후 부름) */
    @PluginMethod
    public void releaseOwner(PluginCall call) {
        OwnerMode.release(getContext());
        JSObject r = new JSObject();
        r.put("owner", OwnerMode.isOwner(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void relock(PluginCall call) {
        LockStore.relock(getContext());
        OwnerMode.sync(getContext(), false);
        call.resolve();
    }

    /* ---------- 잠금 중 쓸 수 있는 앱 ---------- */
    /** apps: JSON 문자열 ["패키지", ...] */
    @PluginMethod
    public void setAllowApps(PluginCall call) {
        LockStore.setAllowApps(getContext(), call.getString("apps", "[]"));
        OwnerMode.sync(getContext(), false);
        call.resolve();
    }

    /** 홈 화면에 아이콘이 있는 앱 목록 (이름·패키지·작은 아이콘) */
    @PluginMethod
    public void listApps(PluginCall call) {
        new Thread(() -> {
            try {
                PackageManager pm = getContext().getPackageManager();
                Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> list = pm.queryIntentActivities(i, 0);
                Set<String> seen = new HashSet<>();
                JSArray out = new JSArray();
                for (ResolveInfo r : list) {
                    String pkg = r.activityInfo.packageName;
                    if (pkg.equals(getContext().getPackageName()) || !seen.add(pkg)) continue;
                    JSObject o = new JSObject();
                    o.put("pkg", pkg);
                    o.put("label", r.loadLabel(pm).toString());
                    o.put("icon", iconData(r.loadIcon(pm)));
                    out.put(o);
                }
                JSObject res = new JSObject();
                res.put("apps", out);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("앱 목록을 못 읽었어: " + e.getMessage());
            }
        }).start();
    }

    private static String iconData(Drawable d) {
        try {
            int size = 72;
            Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(b);
            d.setBounds(0, 0, size, size);
            d.draw(c);
            ByteArrayOutputStream os = new ByteArrayOutputStream();
            b.compress(Bitmap.CompressFormat.PNG, 100, os);
            return "data:image/png;base64," + Base64.encodeToString(os.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) { return ""; }
    }

    @PluginMethod
    public void launchApp(PluginCall call) {
        String pkg = call.getString("pkg", "");
        Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) { call.reject("앱을 못 열었어"); return; }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /* ---------- 설정 화면 열기 ---------- */
    @PluginMethod
    public void openAccessibility(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** 앱 정보 화면 (안드로이드 13+: '제한된 설정 허용' 메뉴가 여기 있음) */
    @PluginMethod
    public void openAppInfo(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void openDialer(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_DIAL);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void openMessages(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_MAIN);
        i.addCategory(Intent.CATEGORY_APP_MESSAGING);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
        } catch (Exception e) {
            Intent s = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:"));
            s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(s);
        }
        call.resolve();
    }
}
