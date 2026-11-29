package com.whale7777.timetable;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.accessibility.AccessibilityNodeInfo;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 갤럭시 '모드 및 루틴'에서 지정한 모드를 켜거나 끈다.
 * 삼성은 다른 앱용 공개 API가 없어서, 접근성으로 사람이 누르는 순서를 대신 누른다.
 *  모드 및 루틴 열기 → '모드' 탭 → 모드 이름 → 켜기/끄기 → (확인 창이 뜨면 확인) → 교시표로 복귀
 */
final class ModeDriver {
    static final String ROUTINES_PKG = "com.samsung.android.app.routines";
    private static final String[] ON_WORDS = {"켜기", "지금 켜기", "시작", "Turn on", "Start"};
    private static final String[] OFF_WORDS = {"끄기", "지금 끄기", "종료", "Turn off", "Stop"};
    private static final String[] OK_WORDS = {"완료", "확인", "켜기", "Done", "OK"};

    private final AccessibilityService svc;
    private final Handler h = new Handler(Looper.getMainLooper());
    private boolean running = false;
    private boolean wantOn;
    private int step, tries;
    private long startedAt;

    ModeDriver(AccessibilityService svc) { this.svc = svc; }

    boolean isRunning() { return running && System.currentTimeMillis() - startedAt < 30000; }

    static String modeName(Context c) { return LockStore.prefs(c).getString("modeName", "").trim(); }

    /** 모드 켜기(on=true) / 끄기 시작 */
    void run(boolean on) {
        String name = modeName(svc);
        if (name.isEmpty()) { log(svc, "모드 이름이 비어 있어서 건너뜀"); return; }
        if (isRunning()) return;
        running = true; wantOn = on; step = 0; tries = 0; startedAt = System.currentTimeMillis();
        log(svc, (on ? "켜기" : "끄기") + " 시작: " + name);
        Intent i = svc.getPackageManager().getLaunchIntentForPackage(ROUTINES_PKG);
        try {
            if (i != null) {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                svc.startActivity(i);
                step = 2;                     // 바로 모드 및 루틴 화면
            } else {
                Intent s = new Intent(Settings.ACTION_SETTINGS);
                s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                svc.startActivity(s);
                step = 1;                     // 설정 → '모드 및 루틴' 찾아 누르기
            }
        } catch (Exception e) {
            fail("화면 열기 실패: " + e.getMessage());
            return;
        }
        later(1600);
    }

    private void later(long ms) { h.postDelayed(this::tick, ms); }

    private void tick() {
        if (!running) return;
        if (System.currentTimeMillis() - startedAt > 30000) { fail("시간 초과 (step " + step + ")"); return; }
        AccessibilityNodeInfo root = svc.getRootInActiveWindow();
        if (root == null) { retry("화면을 못 읽음"); return; }
        String name = modeName(svc);
        switch (step) {
            case 1: // 설정 앱에서 '모드 및 루틴'
                if (clickText(root, new String[]{"모드 및 루틴", "Modes and Routines"}, false)) { step = 2; tries = 0; later(1600); }
                else { scroll(root); retry("설정에서 '모드 및 루틴'을 못 찾음"); }
                return;
            case 2: // '모드' 탭
                clickText(root, new String[]{"모드", "Modes"}, true);
                step = 3; tries = 0; later(900);
                return;
            case 3: // 모드 이름
                if (clickText(root, new String[]{name}, true)) { step = 4; tries = 0; later(1400); }
                else { scroll(root); retry("'" + name + "' 모드를 못 찾음"); }
                return;
            case 4: { // 켜기/끄기 버튼
                String[] want = wantOn ? ON_WORDS : OFF_WORDS, other = wantOn ? OFF_WORDS : ON_WORDS;
                if (clickText(root, want, true)) { step = 5; tries = 0; later(1200); return; }
                if (findText(root, other, true) != null) { finish("이미 " + (wantOn ? "켜져" : "꺼져") + " 있음"); return; }
                retry((wantOn ? "켜기" : "끄기") + " 버튼을 못 찾음");
                return;
            }
            case 5: // 확인 창 (있으면)
                if (clickText(root, OK_WORDS, true)) log(svc, "확인 창 누름");
                finish(wantOn ? "모드 켬" : "모드 끔");
                return;
        }
    }

    private void retry(String why) {
        if (++tries >= 4) { fail(why); return; }
        later(900);
    }

    private void finish(String msg) {
        running = false;
        log(svc, "✓ " + msg);
        LockStore.prefs(svc).edit().putBoolean("modeOnByUs", wantOn).apply();
        back();
    }

    private void fail(String msg) {
        running = false;
        log(svc, "✗ " + msg);
        back();
    }

    /** 교시표로 돌아가기 (잠금 중이면 잠금 화면) */
    private void back() {
        h.postDelayed(() -> {
            Intent i = new Intent(svc, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            try { svc.startActivity(i); } catch (Exception e) { svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME); }
        }, 400);
    }

    /* ---------- 화면 노드 도우미 ---------- */
    private static AccessibilityNodeInfo findText(AccessibilityNodeInfo root, String[] words, boolean exact) {
        for (String w : words) {
            List<AccessibilityNodeInfo> list = root.findAccessibilityNodeInfosByText(w);
            if (list == null) continue;
            for (AccessibilityNodeInfo n : list) {
                CharSequence t = n.getText() != null ? n.getText() : n.getContentDescription();
                if (t == null) continue;
                String s = t.toString().trim();
                if (exact ? s.equals(w) : s.contains(w)) return n;
            }
        }
        return null;
    }

    private static boolean clickText(AccessibilityNodeInfo root, String[] words, boolean exact) {
        AccessibilityNodeInfo n = findText(root, words, exact);
        while (n != null && !n.isClickable()) n = n.getParent();
        return n != null && n.isEnabled() && n.performAction(AccessibilityNodeInfo.ACTION_CLICK);
    }

    private static void scroll(AccessibilityNodeInfo root) {
        List<AccessibilityNodeInfo> q = new ArrayList<>();
        q.add(root);
        for (int i = 0; i < q.size() && i < 300; i++) {
            AccessibilityNodeInfo n = q.get(i);
            if (n == null) continue;
            if (n.isScrollable()) { n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD); return; }
            for (int c = 0; c < n.getChildCount(); c++) q.add(n.getChild(c));
        }
    }

    /* ---------- 동작 기록 (설정 화면에서 보임, 최근 20줄) ---------- */
    static void log(Context c, String msg) {
        SharedPreferences p = LockStore.prefs(c);
        String line = new SimpleDateFormat("MM/dd HH:mm:ss", Locale.KOREA).format(new Date()) + "  " + msg;
        String old = p.getString("log", "");
        String all = line + (old.isEmpty() ? "" : "\n" + old);
        String[] parts = all.split("\n");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < Math.min(20, parts.length); i++) { if (i > 0) sb.append('\n'); sb.append(parts[i]); }
        p.edit().putString("log", sb.toString()).apply();
    }
}
