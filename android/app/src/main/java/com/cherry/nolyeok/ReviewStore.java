package com.cherry.nolyeok;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Card pools and settings handed over by the web layer, plus actions taken on the lock screen. */
public class ReviewStore {
    public static class Card {
        public String id, q, a, folder = "";
        public int stars;
        public List<String> qi = new ArrayList<>(), ai = new ArrayList<>();
    }

    private static SharedPreferences sp(Context c) {
        return c.getSharedPreferences("review", Context.MODE_PRIVATE);
    }

    public static void save(Context c, String kind, String prefs, String cards) {
        sp(c).edit().putString(kind + ".prefs", prefs).putString(kind + ".cards", cards).apply();
    }

    public static JSONObject prefs(Context c, String kind) {
        try {
            return new JSONObject(sp(c).getString(kind + ".prefs", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    public static boolean enabled(Context c, String kind) {
        return prefs(c, kind).optBoolean("enabled", false);
    }

    private static List<String> list(JSONArray a) {
        List<String> l = new ArrayList<>();
        if (a != null) for (int i = 0; i < a.length(); i++) l.add(a.optString(i));
        return l;
    }

    /** 잠금화면용 카드 사진은 앱 내부 폴더 card_images/ 에 파일로 둔다 */
    public static java.io.File imageFile(Context c, String name) {
        java.io.File dir = new java.io.File(c.getFilesDir(), "card_images");
        if (!dir.exists()) dir.mkdirs();
        return new java.io.File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
    }

    public static List<Card> cards(Context c, String kind) {
        List<Card> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(sp(c).getString(kind + ".cards", "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Card k = new Card();
                k.id = o.optString("id");
                k.q = o.optString("q");
                k.a = o.optString("a");
                k.stars = o.optInt("s", 0);
                k.folder = o.optString("f", "");
                k.qi = list(o.optJSONArray("qi"));
                k.ai = list(o.optJSONArray("ai"));
                out.add(k);
            }
        } catch (JSONException ignored) {}
        return out;
    }

    /** Next card for the lock screen: random, or in order (position remembered). Learned cards are skipped. */
    public static Card next(Context c, String kind) {
        List<Card> all = cards(c, kind);
        JSONObject p = prefs(c, kind);
        java.util.Set<String> learned = learnedIds(c);
        List<Card> list = new ArrayList<>();
        String pool = p.optString("pool", "learning");
        for (Card k : all) if (!(pool.equals("learning") && learned.contains(k.id))) list.add(k);
        if (list.isEmpty()) return null;
        if ("sequential".equals(p.optString("order"))) {
            int i = sp(c).getInt(kind + ".pos", 0) % list.size();
            sp(c).edit().putInt(kind + ".pos", i + 1).apply();
            return list.get(i);
        }
        return list.get(new Random().nextInt(list.size()));
    }

    private static java.util.Set<String> learnedIds(Context c) {
        java.util.Set<String> s = new java.util.HashSet<>();
        try {
            JSONArray a = new JSONArray(sp(c).getString("actions", "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                if (o.optBoolean("learned", false)) s.add(o.optString("id"));
            }
        } catch (JSONException ignored) {}
        return s;
    }

    public static synchronized void addAction(Context c, String id, Boolean learned, Integer star) {
        try {
            JSONArray a = new JSONArray(sp(c).getString("actions", "[]"));
            JSONObject o = new JSONObject();
            o.put("id", id);
            if (learned != null) o.put("learned", learned.booleanValue());
            if (star != null) o.put("star", star.intValue());
            a.put(o);
            sp(c).edit().putString("actions", a.toString()).apply();
        } catch (JSONException ignored) {}
    }

    public static synchronized String takeActions(Context c) {
        String s = sp(c).getString("actions", "[]");
        sp(c).edit().putString("actions", "[]").apply();
        return s;
    }

    public static boolean ko() {
        return Locale.getDefault().getLanguage().equals("ko");
    }

    public static String tr(String ko, String en) {
        return ko() ? ko : en;
    }
}
