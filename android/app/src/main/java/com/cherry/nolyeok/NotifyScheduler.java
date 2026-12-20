package com.cherry.nolyeok;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.Calendar;
import org.json.JSONArray;
import org.json.JSONObject;

/** Works out the next notification time from the fixed times, the repeat interval and the weekdays. */
public class NotifyScheduler {
    static PendingIntent pi(Context c) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, NotifyReceiver.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    public static void scheduleNext(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        am.cancel(pi(c));
        JSONObject p = ReviewStore.prefs(c, "notify");
        if (!p.optBoolean("enabled", false)) return;
        long next = nextTime(p, System.currentTimeMillis());
        if (next <= 0) return;
        if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pi(c));
        else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pi(c));
    }

    static long nextTime(JSONObject p, long now) {
        JSONArray days = p.optJSONArray("days");
        JSONArray times = p.optJSONArray("times");
        int interval = p.optInt("intervalMin", 0);
        int from = p.optInt("fromHour", 9), to = p.optInt("toHour", 23);
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(now);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        // walk forward minute by minute over the next 8 days (cheap enough, ~11k steps)
        for (int i = 1; i <= 8 * 24 * 60; i++) {
            cal.add(Calendar.MINUTE, 1);
            int dow = cal.get(Calendar.DAY_OF_WEEK) - 1;
            if (days != null && days.length() == 7 && !days.optBoolean(dow, true)) continue;
            int h = cal.get(Calendar.HOUR_OF_DAY), m = cal.get(Calendar.MINUTE);
            String hm = String.format(java.util.Locale.US, "%02d:%02d", h, m);
            if (times != null) for (int k = 0; k < times.length(); k++) {
                JSONObject t = times.optJSONObject(k);
                if (t != null && t.optBoolean("on", true) && hm.equals(t.optString("time"))) return cal.getTimeInMillis();
            }
            boolean inWindow = from <= to ? (h >= from && h <= to) : (h >= from || h <= to);
            if (interval > 0 && inWindow && (h * 60 + m) % interval == 0) return cal.getTimeInMillis();
        }
        return -1;
    }
}
