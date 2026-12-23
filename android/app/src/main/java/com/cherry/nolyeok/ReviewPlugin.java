package com.cherry.nolyeok;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Review")
public class ReviewPlugin extends Plugin {
    private static ReviewPlugin instance;

    @Override
    public void load() { instance = this; }

    /** 앱이 켜져 있을 때 알림을 누르면 웹 쪽에 알린다 */
    static void emitOpenCard() {
        if (instance != null) instance.notifyListeners("openCard", new JSObject(), true);
    }

    @PluginMethod
    public void takeOpenCard(PluginCall call) {
        JSObject r = new JSObject();
        r.put("id", MainActivity.pendingCard);
        MainActivity.pendingCard = null;
        call.resolve(r);
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String kind = call.getString("kind", "lock");
        ReviewStore.save(getContext(), kind, call.getString("prefs", "{}"), call.getString("cards", "[]"));
        if ("lock".equals(kind)) {
            LockService.sync(getContext());
        } else {
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1001);
            }
            NotifyScheduler.scheduleNext(getContext());
            if (Boolean.TRUE.equals(call.getBoolean("test", false))) {
                JSObject r = new JSObject();
                boolean enabled = androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
                r.put("enabled", enabled);
                r.put("cards", ReviewStore.cards(getContext(), "notify").size());
                String err = null;
                try { if (enabled) NotifyReceiver.show(getContext()); } catch (Exception e) { err = e.toString(); }
                r.put("error", err);
                WidgetProvider.refreshAll(getContext());
                call.resolve(r);
                return;
            }
        }
        WidgetProvider.refreshAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void takeActions(PluginCall call) {
        JSObject r = new JSObject();
        r.put("actions", ReviewStore.takeActions(getContext()));
        call.resolve(r);
    }

    /** 아직 파일로 없는 사진 이름만 돌려준다 */
    @PluginMethod
    public void missingImages(PluginCall call) {
        com.getcapacitor.JSArray out = new com.getcapacitor.JSArray();
        try {
            org.json.JSONArray names = call.getArray("names");
            for (int i = 0; i < names.length(); i++) {
                String n = names.getString(i);
                if (!ReviewStore.imageFile(getContext(), n).exists()) out.put(n);
            }
        } catch (Exception ignored) {}
        JSObject r = new JSObject();
        r.put("names", out);
        call.resolve(r);
    }

    @PluginMethod
    public void saveImage(PluginCall call) {
        try {
            byte[] bytes = android.util.Base64.decode(call.getString("data", ""), android.util.Base64.DEFAULT);
            java.io.FileOutputStream fo = new java.io.FileOutputStream(ReviewStore.imageFile(getContext(), call.getString("name", "x")));
            fo.write(bytes);
            fo.close();
            call.resolve();
        } catch (Exception e) { call.reject(e.toString()); }
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void hasOverlayPermission(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", Settings.canDrawOverlays(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
