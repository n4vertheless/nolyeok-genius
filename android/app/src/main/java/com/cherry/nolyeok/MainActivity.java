package com.cherry.nolyeok;

import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** 알림에서 눌러서 열 카드 id (웹 쪽이 takeOpenCard로 가져가면 비움) */
    static String pendingCard = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReviewPlugin.class);
        registerPlugin(GoogleAuthPlugin.class);
        super.onCreate(savedInstanceState);
        keepContentOutOfSystemBars();
        takeCardFrom(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (takeCardFrom(intent)) ReviewPlugin.emitOpenCard();
    }

    private boolean takeCardFrom(Intent intent) {
        String id = intent == null ? null : intent.getStringExtra("openCard");
        if (id == null) return false;
        pendingCard = id;
        intent.removeExtra("openCard");
        return true;
    }

    /** 앱 화면이 상태바·내비게이션 바 밑으로 들어가지 않게 그만큼 띄우고, 그 자리는 색으로 칠한다 */
    private void keepContentOutOfSystemBars() {
        View web = getBridge().getWebView();
        View parent = (View) web.getParent();
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        BarsBackground bg = new BarsBackground(dark ? 0xFF1C1F24 : 0xFF1F2F99, dark ? 0xFF121417 : 0xFFF4F5F7);
        parent.setBackground(bg);
        androidx.core.view.WindowInsetsControllerCompat ctl = new androidx.core.view.WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        ctl.setAppearanceLightStatusBars(false); // 남색 위에 흰 아이콘
        ctl.setAppearanceLightNavigationBars(!dark);
        ViewCompat.setOnApplyWindowInsetsListener(parent, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) web.getLayoutParams();
            lp.topMargin = bars.top;
            lp.bottomMargin = Math.max(bars.bottom, ime.bottom);
            lp.leftMargin = bars.left;
            lp.rightMargin = bars.right;
            web.setLayoutParams(lp);
            bg.top = bars.top;
            bg.invalidateSelf();
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(parent);
    }

    static class BarsBackground extends Drawable {
        final Paint topPaint = new Paint(), restPaint = new Paint();
        int top = 0;
        BarsBackground(int topColor, int restColor) { topPaint.setColor(topColor); restPaint.setColor(restColor); }
        @Override public void draw(Canvas c) {
            android.graphics.Rect b = getBounds();
            c.drawRect(b.left, b.top, b.right, b.top + top, topPaint);
            c.drawRect(b.left, b.top + top, b.right, b.bottom, restPaint);
        }
        @Override public void setAlpha(int a) {}
        @Override public void setColorFilter(ColorFilter f) {}
        @Override public int getOpacity() { return PixelFormat.OPAQUE; }
    }
}
