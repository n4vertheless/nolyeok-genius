package com.cherry.nolyeok;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.WindowInsets;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Random;

/** The card shown over the lock screen (like 암기짱's lock screen study). */
public class LockActivity extends Activity {
    static final int[] STAR_COLORS = { 0x55FFFFFF, 0xFFF5C542, 0xFF2ECC9A, 0xFF3A9BE0, 0xFF8E5CE6, 0xFFEF5350 };
    private ReviewStore.Card card;
    private boolean swapped, revealed;
    private int stars;
    private TextView q, a, star, hint, folderTv;
    private LinearLayout qImgs, aImgs;
    private JSONObject prefs;
    private final ArrayList<ReviewStore.Card> history = new ArrayList<>();
    private int pos = -1;
    private LinearLayout body;
    private TextView prevBtn;
    private GestureDetector swipe;
    private long suppressClickUntil = 0;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true);
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        prefs = ReviewStore.prefs(this, "lock");
        int bg;
        try { bg = Color.parseColor(prefs.optString("background", "#1f1f1f")); } catch (Exception e) { bg = 0xFF1F1F1F; }
        boolean light = (Color.red(bg) * 299 + Color.green(bg) * 587 + Color.blue(bg) * 114) / 1000 > 150;
        int fg = light ? 0xFF111111 : 0xFFFFFFFF;
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(bg);
        root.setPadding(dp(24), dp(48), dp(24), dp(24));
        // 하단 내비게이션 바에 버튼이 가리지 않게 시스템 여백만큼 띄운다
        root.setOnApplyWindowInsetsListener((v, ins) -> {
            int bottom = Build.VERSION.SDK_INT >= 30 ? ins.getInsets(WindowInsets.Type.systemBars()).bottom : ins.getSystemWindowInsetBottom();
            int topI = Build.VERSION.SDK_INT >= 30 ? ins.getInsets(WindowInsets.Type.systemBars()).top : ins.getSystemWindowInsetTop();
            v.setPadding(dp(32), Math.max(dp(24), topI + dp(12)), dp(32), bottom + dp(16));
            return ins;
        });

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        star = text("★", 22, fg);
        star.setOnClickListener(v -> { stars = (stars + 1) % 6; paintStar(); ReviewStore.addAction(this, card.id, null, stars); });
        top.addView(star, new LinearLayout.LayoutParams(0, -2, 1));
        TextView open = text(ReviewStore.tr("앱 열기", "Open app"), 15, fg);
        open.setPadding(dp(12), dp(8), dp(12), dp(8));
        open.setOnClickListener(v -> openApp());
        top.addView(open);
        TextView close = text("✕", 22, fg);
        close.setPadding(dp(12), dp(8), dp(4), dp(8));
        close.setOnClickListener(v -> finish());
        top.addView(close);
        root.addView(top);

        ScrollView sv = new ScrollView(this);
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(4), dp(28), dp(4), dp(28));
        folderTv = text("", 12, fg);
        folderTv.setAlpha(0.7f);
        folderTv.setSingleLine(true);
        folderTv.setEllipsize(android.text.TextUtils.TruncateAt.START);
        folderTv.setPadding(dp(10), dp(4), dp(10), dp(4));
        GradientDrawable pill = new GradientDrawable();
        pill.setCornerRadius(dp(20));
        pill.setColor(light ? 0x14000000 : 0x22FFFFFF);
        folderTv.setBackground(pill);
        LinearLayout.LayoutParams fp = new LinearLayout.LayoutParams(-2, -2);
        fp.setMargins(0, 0, 0, dp(12));
        body.addView(folderTv, fp);
        q = text("", 19, fg);
        q.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        body.addView(q);
        qImgs = new LinearLayout(this);
        qImgs.setOrientation(LinearLayout.VERTICAL);
        body.addView(qImgs);
        View line = new View(this);
        line.setBackgroundColor(light ? 0x22000000 : 0x33FFFFFF);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, dp(1));
        lp.setMargins(0, dp(18), 0, dp(18));
        body.addView(line, lp);
        a = text("", 15, fg);
        a.setAlpha(0.85f);
        body.addView(a);
        aImgs = new LinearLayout(this);
        aImgs.setOrientation(LinearLayout.VERTICAL);
        body.addView(aImgs);
        hint = text(ReviewStore.tr("탭해서 정답 보기", "Tap to show answer"), 16, fg);
        hint.setAlpha(0.6f);
        hint.setGravity(Gravity.CENTER);
        hint.setOnClickListener(v -> toggle());
        hint.setPadding(0, dp(40), 0, dp(40));
        GradientDrawable box = new GradientDrawable();
        box.setCornerRadius(dp(12));
        box.setColor(light ? 0x11000000 : 0x22FFFFFF);
        hint.setBackground(box);
        // 정답 보기 칸이 아래 빈 공간까지 채워서, 엄지가 있는 아래쪽 어디를 눌러도 열리게
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(-1, 0, 1f);
        hint.setMinHeight(dp(140));
        body.addView(hint, hp);
        sv.setFillViewport(true);
        sv.addView(body, new ScrollView.LayoutParams(-1, -1));
        sv.setOnClickListener(v -> toggle());
        body.setOnClickListener(v -> toggle());
        a.setOnClickListener(v -> toggle());
        root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));

        // 좌우로 밀어서 넘기기 안내 + 탭으로도 넘길 수 있는 화살표
        LinearLayout nav = new LinearLayout(this);
        nav.setGravity(Gravity.CENTER_VERTICAL);
        nav.setPadding(0, dp(4), 0, dp(10));
        prevBtn = text("‹ " + ReviewStore.tr("이전", "Prev"), 16, fg);
        prevBtn.setPadding(dp(8), dp(10), dp(16), dp(10));
        prevBtn.setOnClickListener(v -> goPrev());
        nav.addView(prevBtn);
        TextView mid = text("⇠ " + ReviewStore.tr("밀어서 넘기기", "Swipe for next") + " ⇢", 13, fg);
        mid.setAlpha(0.45f);
        mid.setGravity(Gravity.CENTER);
        nav.addView(mid, new LinearLayout.LayoutParams(0, -2, 1));
        TextView nextBtn = text(ReviewStore.tr("다음", "Next") + " ›", 16, fg);
        nextBtn.setPadding(dp(16), dp(10), dp(8), dp(10));
        nextBtn.setAlpha(0.8f);
        nextBtn.setOnClickListener(v -> goNext());
        nav.addView(nextBtn);
        root.addView(nav);

        swipe = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onFling(MotionEvent e1, MotionEvent e2, float vx, float vy) {
                if (e1 == null) return false;
                float dx = e2.getX() - e1.getX(), dy = e2.getY() - e1.getY();
                if (Math.abs(dx) > dp(70) && Math.abs(dx) > Math.abs(dy) * 1.5f && Math.abs(vx) > 400) {
                    suppressClickUntil = System.currentTimeMillis() + 400;
                    if (dx < 0) goNext(); else goPrev();
                    return true;
                }
                return false;
            }
        });

        LinearLayout btns = new LinearLayout(this);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(0, dp(56), 1);
        bp.setMargins(dp(4), 0, dp(4), 0);
        if ("nav".equals(prefs.optString("buttons", "grade"))) {
            // 넘기기 모드: 외웠어 버튼 없이 이전 / 다음만 크게
            prevBtn.setVisibility(View.GONE);
            nextBtn.setVisibility(View.GONE);
            Button bigPrev = button("‹ " + ReviewStore.tr("이전", "Prev"), fg, light);
            bigPrev.setOnClickListener(v -> goPrev());
            Button bigNext = button(ReviewStore.tr("다음", "Next") + " ›", fg, light);
            bigNext.setOnClickListener(v -> goNext());
            btns.addView(bigPrev, bp);
            btns.addView(bigNext, bp);
            prevBtn = bigPrev;
        } else {
            Button again = button(ReviewStore.tr("다시 공부", "Study again"), 0xFFEF5350, light);
            again.setOnClickListener(v -> goNext());
            Button learned = button(ReviewStore.tr("외웠어", "Learned"), fg, light);
            learned.setOnClickListener(v -> { ReviewStore.addAction(this, card.id, true, null); goNext(); });
            btns.addView(again, bp);
            btns.addView(learned, bp);
        }
        root.addView(btns);
        setContentView(root);
        if (!goNextCard()) finish();
        else render();
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (swipe != null) swipe.onTouchEvent(ev);
        return super.dispatchTouchEvent(ev);
    }

    /** 다음 카드: 이전으로 갔다가 돌아오는 중이면 기록에서, 아니면 새 카드 */
    private boolean goNextCard() {
        if (pos < history.size() - 1) { pos++; card = history.get(pos); return true; }
        ReviewStore.Card c = ReviewStore.next(this, "lock");
        if (c == null) return false;
        history.add(c);
        if (history.size() > 50) history.remove(0);
        pos = history.size() - 1;
        card = c;
        return true;
    }

    private void goNext() {
        if (!goNextCard()) { finish(); return; }
        slide(-1);
    }

    private void goPrev() {
        if (pos <= 0) { body.animate().translationX(dp(24)).setDuration(90).withEndAction(() -> body.animate().translationX(0).setDuration(120)); return; }
        pos--;
        card = history.get(pos);
        slide(1);
    }

    /** dir -1: 왼쪽으로 빠지고 오른쪽에서 들어옴(다음), 1: 반대(이전) */
    private void slide(int dir) {
        float w = body.getWidth() > 0 ? body.getWidth() : dp(360);
        body.animate().translationX(dir * w).alpha(0f).setDuration(140).withEndAction(() -> {
            render();
            body.setTranslationX(-dir * w);
            body.animate().translationX(0).alpha(1f).setDuration(180);
        });
    }

    private void render() {
        if (prevBtn != null) prevBtn.setAlpha(pos > 0 ? 0.8f : 0.25f);
        String swap = prefs.optString("swap", "default");
        swapped = swap.equals("swap") || (swap.equals("random") && new Random().nextBoolean());
        stars = card.stars;
        paintStar();
        folderTv.setText(card.folder);
        folderTv.setVisibility(card.folder.isEmpty() ? View.GONE : View.VISIBLE);
        q.setText(swapped ? card.a : card.q);
        a.setText(swapped ? card.q : card.a);
        revealed = !prefs.optBoolean("hideAnswer", true);
        fillImages(qImgs, swapped ? card.ai : card.qi);
        fillImages(aImgs, swapped ? card.qi : card.ai);
        q.setVisibility(q.getText().length() > 0 ? View.VISIBLE : View.GONE);
        showAnswer();
    }

    private void showAnswer() {
        int v = revealed ? View.VISIBLE : View.GONE;
        a.setVisibility(revealed && a.getText().length() > 0 ? View.VISIBLE : View.GONE);
        aImgs.setVisibility(v);
        hint.setVisibility(revealed ? View.GONE : View.VISIBLE);
    }

    /** 사진은 화면 폭에 맞춰 줄여서 불러온다 (메모리 절약) */
    private void fillImages(LinearLayout box, java.util.List<String> names) {
        box.removeAllViews();
        int maxW = getResources().getDisplayMetrics().widthPixels - dp(72);
        for (String n : names) {
            java.io.File f = ReviewStore.imageFile(this, n);
            if (!f.exists()) continue;
            android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeFile(f.getPath(), o);
            int sample = 1;
            while (o.outWidth / (sample * 2) >= maxW) sample *= 2;
            o = new android.graphics.BitmapFactory.Options();
            o.inSampleSize = sample;
            android.graphics.Bitmap bm = android.graphics.BitmapFactory.decodeFile(f.getPath(), o);
            if (bm == null) continue;
            android.widget.ImageView iv = new android.widget.ImageView(this);
            iv.setImageBitmap(bm);
            iv.setAdjustViewBounds(true);
            iv.setScaleType(android.widget.ImageView.ScaleType.FIT_START);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
            lp.setMargins(0, dp(12), 0, 0);
            box.addView(iv, lp);
        }
    }

    /** 탭하면 정답 보이기, 다시 탭하면 가리기 */
    private void toggle() {
        if (System.currentTimeMillis() < suppressClickUntil) return;
        revealed = !revealed;
        showAnswer();
    }

    private void paintStar() {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < Math.max(1, stars); i++) s.append('★');
        star.setText(s.toString());
        star.setTextColor(STAR_COLORS[stars]);
    }

    private void openApp() {
        KeyguardManager km = getSystemService(KeyguardManager.class);
        if (Build.VERSION.SDK_INT >= 26 && km != null && km.isKeyguardLocked()) {
            km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { launchMain(); }
            });
        } else launchMain();
    }

    private void launchMain() {
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
        finish();
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setLineSpacing(dp(2), 1.15f);
        t.setTextIsSelectable(false);
        return t;
    }

    private Button button(String s, int color, boolean light) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        b.setTextColor(color);
        GradientDrawable d = new GradientDrawable();
        d.setCornerRadius(dp(12));
        d.setColor(light ? 0x14000000 : 0x26FFFFFF);
        b.setBackground(d);
        return b;
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    @Override
    protected void onUserLeaveHint() {
        finish();
    }

    @Override
    public void onBackPressed() {
        finish();
    }
}
