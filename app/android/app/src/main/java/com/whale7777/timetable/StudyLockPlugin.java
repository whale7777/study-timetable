package com.whale7777.timetable;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** JS ↔ 공부 잠금 서비스 연결 */
@CapacitorPlugin(name = "StudyLock")
public class StudyLockPlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("serviceOn", StudyLockService.isOn(getContext()));
        r.put("enabled", LockStore.enabled(getContext()));
        r.put("lockedUntil", LockStore.lockedUntil(getContext()));
        r.put("label", LockStore.currentLabel(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        LockStore.setEnabled(getContext(), Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        call.resolve();
    }

    /** windows: JSON 문자열 [{s:시작ms, e:끝ms, t:"과목"}] */
    @PluginMethod
    public void setWindows(PluginCall call) {
        String w = call.getString("windows", "[]");
        LockStore.setWindows(getContext(), w);
        call.resolve();
    }

    @PluginMethod
    public void setUnlockedUntil(PluginCall call) {
        Long until = call.getLong("until", 0L);
        LockStore.setUnlockedUntil(getContext(), until == null ? 0 : until);
        call.resolve();
    }

    /** 갤럭시 모드 설정: name(모드 이름), keep(잠금 중 켜두기), offAfter(끝나면 끄기), blockShade(알림창 막기) */
    @PluginMethod
    public void setMode(PluginCall call) {
        LockStore.prefs(getContext()).edit()
                .putString("modeName", call.getString("name", ""))
                .putBoolean("modeKeep", Boolean.TRUE.equals(call.getBoolean("keep", false)))
                .putBoolean("modeOffAfter", Boolean.TRUE.equals(call.getBoolean("offAfter", true)))
                .putBoolean("blockShade", Boolean.TRUE.equals(call.getBoolean("blockShade", true)))
                .apply();
        call.resolve();
    }

    @PluginMethod
    public void getMode(PluginCall call) {
        android.content.SharedPreferences p = LockStore.prefs(getContext());
        JSObject r = new JSObject();
        r.put("name", p.getString("modeName", ""));
        r.put("keep", p.getBoolean("modeKeep", false));
        r.put("offAfter", p.getBoolean("modeOffAfter", true));
        r.put("blockShade", p.getBoolean("blockShade", true));
        r.put("log", p.getString("log", ""));
        r.put("hasRoutines", getContext().getPackageManager().getLaunchIntentForPackage(ModeDriver.ROUTINES_PKG) != null);
        call.resolve(r);
    }

    /** 지금 모드 켜보기/꺼보기 (접근성 서비스가 켜져 있어야 함) */
    @PluginMethod
    public void testMode(PluginCall call) {
        StudyLockService s = StudyLockService.instance;
        if (s == null) { call.reject("접근성 서비스가 꺼져 있어"); return; }
        s.testMode(Boolean.TRUE.equals(call.getBoolean("on", true)));
        call.resolve();
    }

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

    /** 전화·문자 앱 열기 (잠금 화면 버튼) */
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
