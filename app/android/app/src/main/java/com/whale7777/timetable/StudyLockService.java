package com.whale7777.timetable;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.provider.Telephony;
import android.telecom.TelecomManager;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * 공부 잠금: 잠금 시간에 허용되지 않은 앱이 켜지면 그 앱 위에 차단 화면을 덮고 재생 중인 소리를 멈춘다.
 * 홈 화면·전화·메시지·키보드·사용자가 고른 앱은 그냥 쓸 수 있다.
 * 설정 앱도 막혀서 잠금 중에는 이 서비스를 끌 수 없다.
 */
public class StudyLockService extends AccessibilityService {

    static final Set<String> BASE_ALLOW = new HashSet<>(Arrays.asList(
            "com.samsung.android.dialer", "com.samsung.android.incallui", "com.samsung.android.messaging",
            "com.samsung.android.app.contacts", "com.samsung.android.contacts",
            "com.google.android.dialer", "com.google.android.apps.messaging", "com.google.android.contacts",
            "com.android.dialer", "com.android.incallui", "com.android.mms", "com.android.messaging",
            "com.android.contacts", "com.android.phone", "com.android.server.telecom",
            "com.android.emergency", "com.samsung.android.emergency", "com.google.android.apps.safetyhub"
    ));
    // 홈 화면 아이콘이 없어도 잠금을 풀 수 있는 화면이라 늘 막는 것 (설정·접근성)
    private static final Set<String> ALWAYS_BLOCK = new HashSet<>(Arrays.asList(
            "com.android.settings", "com.samsung.android.settings", "com.android.settings.intelligence",
            "com.samsung.accessibility", "com.samsung.android.accessibility.talkback",
            "com.google.android.marvin.talkback", "com.samsung.android.lool", "com.samsung.android.sm.devicesecurity"
    ));
    /** 홈 화면 아이콘이 있는 앱인지 (없으면 스크린샷 툴바·설치 창·공유 창 같은 시스템 창이라 잠금에서 뺌) */
    private final Map<String, Boolean> launchable = new HashMap<>();
    private boolean isLaunchable(String pkg) {
        Boolean b = launchable.get(pkg);
        if (b == null) {
            try { b = getPackageManager().getLaunchIntentForPackage(pkg) != null; } catch (Exception e) { b = true; }
            launchable.put(pkg, b);
        }
        return b;
    }
    /** 차단 화면을 걷지도 덮지도 않는 창: 알림창·키보드·아이콘 없는 시스템 창 */
    private boolean isNeutral(String pkg) {
        if (ALWAYS_BLOCK.contains(pkg)) return false;
        return neutral.contains(pkg) || !isLaunchable(pkg);
    }
    // 완전 봉쇄 중에도 되는 것: 전화·긴급
    static final Set<String> TOTAL_ALLOW = new HashSet<>(Arrays.asList(
            "com.samsung.android.dialer", "com.samsung.android.incallui", "com.google.android.dialer", "com.android.dialer",
            "com.android.incallui", "com.android.phone", "com.android.server.telecom",
            "com.android.emergency", "com.samsung.android.emergency", "com.google.android.apps.safetyhub"
    ));
    private long lastLaunch = 0;
    // 알림창·키보드·시스템 창: 이 창이 떴다고 차단 화면을 걷지도 덮지도 않음
    private Set<String> neutral = new HashSet<>(Arrays.asList("com.android.systemui", "android"));

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Set<String> allow = new HashSet<>();
    private int allowVer = -1;
    private WindowManager wm;
    private View overlay;
    private TextView ovTime, ovApp, ovLeft, ovLabel, ovPick;
    private Button ovGo, ovHome;
    private LinearLayout ovQuick;
    private String blockedPkg = null;
    private long lastQuickDraw = -1;

    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            try { checkForeground(null); } catch (Exception ignored) { }
            try { OwnerMode.sync(StudyLockService.this, false); } catch (Exception ignored) { }
            try { RemotePoll.maybe(StudyLockService.this, 20000); } catch (Exception ignored) { }
            try { MainActivity.applyLockTask(); } catch (Exception ignored) { }
            handler.postDelayed(this, overlay != null ? 1000 : 2000);
        }
    };

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        buildAllowList();
        handler.removeCallbacks(watchdog);
        handler.post(watchdog);
    }

    private void buildAllowList() {
        Set<String> s = new HashSet<>(BASE_ALLOW);
        s.addAll(LockStore.allowApps(this));
        PackageManager pm = getPackageManager();
        try {   // 홈 화면(런처)
            Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            for (ResolveInfo r : pm.queryIntentActivities(home, 0)) s.add(r.activityInfo.packageName);
        } catch (Exception ignored) { }
        try {
            TelecomManager tm = (TelecomManager) getSystemService(Context.TELECOM_SERVICE);
            if (tm != null && tm.getDefaultDialerPackage() != null) s.add(tm.getDefaultDialerPackage());
        } catch (Exception ignored) { }
        try {
            String sms = Telephony.Sms.getDefaultSmsPackage(this);
            if (sms != null) s.add(sms);
        } catch (Exception ignored) { }
        Set<String> n = new HashSet<>(Arrays.asList("com.android.systemui", "android"));
        try {   // 키보드
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) for (InputMethodInfo i : imm.getEnabledInputMethodList()) n.add(i.getPackageName());
        } catch (Exception ignored) { }
        neutral = n;
        launchable.clear();
        allow = s;
        allowVer = LockStore.prefs(this).getInt("allowVer", 0);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence pkg = event.getPackageName();
        if (pkg == null) return;
        String p = pkg.toString();
        // 우리 차단 화면이 만든 이벤트는 무시 (교시표 화면이 실제로 떠 있을 때만 허용 처리)
        if (p.equals(getPackageName()) && !MainActivity.visible) return;
        if (isNeutral(p)) return;
        checkForeground(p);
    }

    private void checkForeground(String pkg) {
        if (LockStore.prefs(this).getInt("allowVer", 0) != allowVer) buildAllowList();
        if (LockStore.lockedUntil(this) == 0) { hideOverlay(); return; }
        if (pkg == null) {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null || root.getPackageName() == null) { updateOverlay(); return; }
            pkg = root.getPackageName().toString();
            if ((pkg.equals(getPackageName()) && !MainActivity.visible) || isNeutral(pkg)) { updateOverlay(); return; }
        }
        if (LockStore.total(this)) {
            // 완전 봉쇄: 홈 화면도 막고 교시표·전화만. 교시표를 바로 앞으로
            if (pkg.equals(getPackageName()) || TOTAL_ALLOW.contains(pkg)) { hideOverlay(); return; }
            long now = System.currentTimeMillis();
            if (now - lastLaunch > 2500) {
                lastLaunch = now;
                try {
                    Intent i = new Intent(this, MainActivity.class);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                    startActivity(i);
                } catch (Exception ignored) { }
            }
            showOverlay(pkg);
            return;
        }
        if (!ALWAYS_BLOCK.contains(pkg) && (allow.contains(pkg) || pkg.equals(getPackageName()))) { hideOverlay(); return; }
        showOverlay(pkg);
    }

    /* ---------- 재생 중인 소리 멈추기 ---------- */
    private void pauseMedia() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null || !am.isMusicActive()) return;
            long t = SystemClock.uptimeMillis();
            am.dispatchMediaKeyEvent(new KeyEvent(t, t, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
            am.dispatchMediaKeyEvent(new KeyEvent(t, t, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
        } catch (Exception ignored) { }
    }

    /* ---------- 차단 화면 ---------- */
    private int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    private TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(sp); t.setTextColor(color); t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private Button button(String s, boolean primary, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s); b.setAllCaps(false); b.setTextSize(15);
        b.setStateListAnimator(null);
        b.setTextColor(primary ? Color.parseColor("#151515") : Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(6));
        if (primary) bg.setColor(Color.WHITE);
        else { bg.setColor(Color.TRANSPARENT); bg.setStroke(dp(1), Color.parseColor("#40FFFFFF")); }
        b.setBackground(bg);
        b.setMinWidth(0); b.setMinimumWidth(0); b.setMinHeight(0); b.setMinimumHeight(dp(42));
        b.setPadding(dp(16), dp(8), dp(16), dp(8));
        b.setOnClickListener(l);
        return b;
    }

    private String appLabel(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (Exception e) { return pkg; }
    }

    private void showOverlay(String pkg) {
        boolean newApp = !pkg.equals(blockedPkg);
        blockedPkg = pkg;
        if (newApp) pauseMedia();
        if (overlay == null) {
            FrameLayout root = new FrameLayout(this);
            root.setBackgroundColor(Color.parseColor("#F5151515"));
            root.setClickable(true);   // 아래 앱으로 터치가 안 넘어가게

            LinearLayout col = new LinearLayout(this);
            col.setOrientation(LinearLayout.VERTICAL);
            col.setGravity(Gravity.CENTER_HORIZONTAL);
            col.setPadding(dp(24), dp(24), dp(24), dp(24));

            col.addView(text("공부 시간이야", 15, Color.parseColor("#99FFFFFF"), false));
            ovLabel = text("", 30, Color.WHITE, true);
            col.addView(ovLabel);
            ovTime = text("", 52, Color.WHITE, false);
            ovTime.setTypeface(Typeface.MONOSPACE);
            col.addView(ovTime);
            ovApp = text("", 14, Color.parseColor("#99FFFFFF"), false);
            ovApp.setPadding(0, dp(6), 0, dp(18));
            col.addView(ovApp);

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER);
            Button home = button("홈으로", true, v -> { hideOverlay(); performGlobalAction(GLOBAL_ACTION_HOME); });
            Button app = button("교시표 열기", false, v -> {
                hideOverlay();
                Intent i = new Intent(this, MainActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                startActivity(i);
            });
            ovHome = home;
            row.addView(home);
            LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(-2, -2);
            gap.leftMargin = dp(10);
            row.addView(app, gap);
            col.addView(row);

            ovLeft = text("", 14, Color.parseColor("#99FFFFFF"), false);
            ovLeft.setPadding(0, dp(30), 0, dp(10));
            col.addView(ovLeft);
            ovQuick = new LinearLayout(this);
            ovQuick.setOrientation(LinearLayout.VERTICAL);
            ovQuick.setGravity(Gravity.CENTER_HORIZONTAL);
            col.addView(ovQuick);

            root.addView(col, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));

            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                    PixelFormat.TRANSLUCENT);
            try { wm.addView(root, lp); overlay = root; lastQuickDraw = -1; }
            catch (Exception e) {   // 덮기 실패하면 홈으로
                performGlobalAction(GLOBAL_ACTION_HOME);
                return;
            }
        }
        ovApp.setText("'" + appLabel(pkg) + "'은(는) 공부 시간에 막혀 있어");
        updateOverlay();
    }

    private void updateOverlay() {
        if (overlay == null) return;
        long end = LockStore.lockedUntil(this);
        if (end == 0) { hideOverlay(); return; }
        long left = Math.max(0, end - System.currentTimeMillis());
        ovTime.setText(left >= 3600000 ? String.format("%d:%02d:%02d", left / 3600000, (left / 60000) % 60, (left / 1000) % 60)
                : String.format("%02d:%02d", left / 60000, (left / 1000) % 60));
        ovLabel.setText(LockStore.currentLabel(this));
        if (ovHome != null) ovHome.setVisibility(LockStore.total(this) ? View.GONE : View.VISIBLE);
        if (LockStore.remoteLock(this)) {
            if (lastQuickDraw != -2) {
                lastQuickDraw = -2;
                ovQuick.removeAllViews(); ovPick = null; ovGo = null;
                ovLeft.setText(LockStore.total(this) ? "부모님이 완전 봉쇄를 걸었어. 교시표와 전화만 쓸 수 있어" : "부모님이 잠갔어. 부모님만 풀 수 있어");
            }
            return;
        }
        if (lastQuickDraw == -2) lastQuickDraw = -1;

        // 잠깐 해제 버튼 (남은 분이 바뀔 때만 다시 그림)
        long remMin = LockStore.remainingMs(this) / 60000;
        if (remMin == lastQuickDraw) return;
        lastQuickDraw = remMin;
        ovQuick.removeAllViews();
        ovPick = null; ovGo = null;
        if (LockStore.allowanceMin(this) == 0) {
            ovLeft.setText("잠깐 해제는 교시표 설정에서 하루 시간을 정해야 쓸 수 있어");
            return;
        }
        if (remMin < 1) { ovLeft.setText("오늘 잠깐 해제 시간을 다 썼어"); return; }
        ovLeft.setText("잠깐 해제 · 오늘 " + remMin + "분 남음");

        // -10 -5 -1 [N분] +1 +5 +10 → N분 풀기
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        int[] steps = {-10, -5, -1, 0, 1, 5, 10};
        for (int st : steps) {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
            lp.leftMargin = dp(2); lp.rightMargin = dp(2);
            if (st == 0) {
                ovPick = text("", 20, Color.WHITE, true);
                ovPick.setMinWidth(dp(64));
                row.addView(ovPick, lp);
                continue;
            }
            Button b = button((st > 0 ? "+" : "−") + Math.abs(st), false, v -> setPick(LockStore.quickPick(this) + st));
            b.setPadding(dp(8), dp(6), dp(8), dp(6));
            b.setTextSize(13);
            row.addView(b, lp);
        }
        ovQuick.addView(row);
        ovGo = button("", true, v -> {
            if (LockStore.quickUnlock(this, LockStore.quickPick(this))) hideOverlay();
            else { lastQuickDraw = -1; updateOverlay(); }
        });
        LinearLayout.LayoutParams glp = new LinearLayout.LayoutParams(-1, -2);
        glp.topMargin = dp(12);
        ovQuick.addView(ovGo, glp);
        setPick(LockStore.quickPick(this));
    }

    private void setPick(int m) {
        int max = (int) (LockStore.remainingMs(this) / 60000);
        m = Math.max(1, Math.min(Math.max(1, max), m));
        LockStore.setQuickPick(this, m);
        if (ovPick != null) ovPick.setText(m + "분");
        if (ovGo != null) ovGo.setText(m + "분 풀기");
    }

    private void hideOverlay() {
        blockedPkg = null;
        if (overlay == null) return;
        try { wm.removeView(overlay); } catch (Exception ignored) { }
        overlay = null;
    }

    @Override public void onInterrupt() { }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(watchdog);
        hideOverlay();
        super.onDestroy();
    }

    /** 이 접근성 서비스가 켜져 있는지 */
    static boolean isOn(Context c) {
        String want = c.getPackageName() + "/" + StudyLockService.class.getName();
        String alt = c.getPackageName() + "/." + StudyLockService.class.getSimpleName();
        String list = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (list == null) return false;
        for (String s : list.split(":")) if (s.equalsIgnoreCase(want) || s.equalsIgnoreCase(alt)) return true;
        return false;
    }
}
