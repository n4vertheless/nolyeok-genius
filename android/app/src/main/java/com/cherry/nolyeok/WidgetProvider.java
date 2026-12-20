package com.cherry.nolyeok;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.RemoteViews;
import java.util.List;
import java.util.Random;

/** Home screen card widget: tap the card to show the answer, ▶ for the next card. Uses the lock screen deck choice. */
public class WidgetProvider extends AppWidgetProvider {
    static final String NEXT = "com.cherry.nolyeok.WIDGET_NEXT", FLIP = "com.cherry.nolyeok.WIDGET_FLIP";

    public static void refreshAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, WidgetProvider.class));
        if (ids.length > 0) new WidgetProvider().onUpdate(c, m, ids);
    }

    private static SharedPreferences sp(Context c) {
        return c.getSharedPreferences("widget", Context.MODE_PRIVATE);
    }

    private static List<ReviewStore.Card> pool(Context c) {
        List<ReviewStore.Card> l = ReviewStore.cards(c, "lock");
        return l.isEmpty() ? ReviewStore.cards(c, "notify") : l;
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        List<ReviewStore.Card> cards = pool(c);
        int idx = sp(c).getInt("idx", 0);
        boolean flipped = sp(c).getBoolean("flipped", false);
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_card);
            if (cards.isEmpty()) {
                v.setTextViewText(R.id.w_q, ReviewStore.tr("앱의 잠금화면 설정에서 덱을 골라줘", "Choose decks in the app's Lock Screen settings"));
                v.setViewVisibility(R.id.w_a, View.GONE);
            } else {
                ReviewStore.Card k = cards.get(idx % cards.size());
                v.setTextViewText(R.id.w_q, k.q);
                v.setTextViewText(R.id.w_a, flipped ? k.a : ReviewStore.tr("탭해서 정답 보기", "Tap to show answer"));
                v.setViewVisibility(R.id.w_a, View.VISIBLE);
            }
            v.setOnClickPendingIntent(R.id.w_card, bc(c, FLIP, 10));
            v.setOnClickPendingIntent(R.id.w_next, bc(c, NEXT, 11));
            PendingIntent open = PendingIntent.getActivity(c, 12, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
            v.setOnClickPendingIntent(R.id.w_open, open);
            m.updateAppWidget(id, v);
        }
    }

    private static PendingIntent bc(Context c, String action, int code) {
        return PendingIntent.getBroadcast(c, code, new Intent(c, WidgetProvider.class).setAction(action), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        super.onReceive(c, intent);
        if (NEXT.equals(intent.getAction())) {
            int n = Math.max(1, pool(c).size());
            sp(c).edit().putInt("idx", new Random().nextInt(n)).putBoolean("flipped", false).apply();
            refreshAll(c);
        } else if (FLIP.equals(intent.getAction())) {
            sp(c).edit().putBoolean("flipped", !sp(c).getBoolean("flipped", false)).apply();
            refreshAll(c);
        }
    }
}
