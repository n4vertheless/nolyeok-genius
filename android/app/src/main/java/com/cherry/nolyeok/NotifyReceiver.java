package com.cherry.nolyeok;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.util.List;
import java.util.Random;

/** Fires at each scheduled time: shows one card as a notification, then schedules the next one. */
public class NotifyReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        String act = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(act) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(act)) {
            LockService.sync(c);
        } else if ("learned".equals(act)) {
            ReviewStore.addAction(c, intent.getStringExtra("id"), true, null);
            c.getSystemService(NotificationManager.class).cancel(88);
            return;
        } else {
            show(c);
        }
        NotifyScheduler.scheduleNext(c);
    }

    public static void show(Context c) {
        List<ReviewStore.Card> cards = ReviewStore.cards(c, "notify");
        if (cards.isEmpty()) return;
        ReviewStore.Card k = cards.get(new Random().nextInt(cards.size()));
        boolean sound = ReviewStore.prefs(c, "notify").optBoolean("sound", true);
        String ch = sound ? "cards_v2" : "cards_silent";
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel n = new NotificationChannel(ch, ReviewStore.tr("카드 알림", "Card notifications") + (sound ? "" : " (silent)"), sound ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_LOW);
            if (!sound) n.setSound(null, null);
            nm.createNotificationChannel(n);
        }
        // 알림을 누르면 앱에서 이 카드를 바로 연다
        Intent oi = new Intent(c, MainActivity.class).putExtra("openCard", k.id).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(c, 1, oi, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent li = new Intent(c, NotifyReceiver.class).setAction("learned").putExtra("id", k.id);
        PendingIntent learned = PendingIntent.getBroadcast(c, 2, li, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, ch)
            .setSmallIcon(R.drawable.ic_stat_card)
            .setContentTitle(k.q)
            .setContentText(ReviewStore.tr("내려서 정답 보기", "Expand for the answer"))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(k.a).setBigContentTitle(k.q))
            .setContentIntent(open)
            .setAutoCancel(true)
            .setPriority(sound ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_LOW)
            .addAction(0, ReviewStore.tr("외웠어", "Learned"), learned);
        nm.notify(88, b.build());
    }
}
