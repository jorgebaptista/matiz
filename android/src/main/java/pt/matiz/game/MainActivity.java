package pt.matiz.game;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.content.ClipData;
import android.net.Uri;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import android.util.Base64;
import androidx.core.content.FileProvider;
import org.json.JSONObject;
import org.json.JSONTokener;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class MainActivity extends Activity {
    private static final int EXPORT_PROGRESS = 1;
    private static final int IMPORT_PROGRESS = 2;
    private WebView game;
    private ValueCallback<Uri[]> importCallback;
    private Uri exportFile;
    private boolean gameLoaded;
    private static final String ASSET_ROOT = "file:///android_asset/";
    private static final String DEFAULT_GAME = ASSET_ROOT + "index.html";
    private final Set<String> editionUrls = new HashSet<>();
    @Override public void onCreate(Bundle state) {
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        setTheme(dark ? android.R.style.Theme_Material_NoActionBar : android.R.style.Theme_Material_Light_NoActionBar);
        super.onCreate(state);
        game = new WebView(this);
        applyTheme(dark);
        game.getSettings().setJavaScriptEnabled(true);
        game.getSettings().setDomStorageEnabled(true);
        game.getSettings().setAllowFileAccess(false);
        game.getSettings().setAllowContentAccess(false);
        editionUrls.add(DEFAULT_GAME);
        try {
            for (String dir : getAssets().list("")) {
                if (dir.matches("[A-Za-z0-9-]+") && Arrays.asList(getAssets().list(dir)).contains("index.html"))
                    editionUrls.add(ASSET_ROOT + dir + "/index.html");
            }
        } catch (IOException e) {
            android.util.Log.w("Matiz", "Could not list bundled editions", e);
        }
        game.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (importCallback != null) importCallback.onReceiveValue(null);
                importCallback = callback;
                // Some apps label JSON as plain or binary data, so the game checks the content instead.
                Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try {
                    startActivityForResult(open, IMPORT_PROGRESS);
                } catch (ActivityNotFoundException e) {
                    android.util.Log.w("Matiz", "No app can open files", e);
                    importCallback = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
        game.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (!editionUrls.contains(url.split("\\?", 2)[0])) return;
                view.evaluateJavascript("document.documentElement.dataset.theme === 'dark'", value -> applyTheme("true".equals(value)));
                gameLoaded = true;
                exportProgress();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (request.isForMainFrame() && "matiz-theme".equals(request.getUrl().getScheme())) {
                    String theme = request.getUrl().getHost();
                    if (view.getUrl() != null && editionUrls.contains(view.getUrl().split("\\?", 2)[0]) && ("dark".equals(theme) || "light".equals(theme)))
                        applyTheme("dark".equals(theme));
                    return true;
                }
                if (request.isForMainFrame() && "matiz-share".equals(request.getUrl().getScheme())) {
                    if (view.getUrl() != null && editionUrls.contains(view.getUrl().split("\\?", 2)[0]))
                        view.evaluateJavascript("window.matizSharePayload ? window.matizSharePayload() : null", MainActivity.this::shareImage);
                    return true;
                }
                if (request.isForMainFrame() && "matiz-export".equals(request.getUrl().getScheme())) {
                    if (view.getUrl() != null && editionUrls.contains(view.getUrl().split("\\?", 2)[0])) chooseExportFile();
                    return true;
                }
                if (request.isForMainFrame() && url.startsWith(BuildConfig.REPORT_PAGES)) {
                    openReport(request.getUrl());
                    return true;
                }
                if (!request.isForMainFrame() || !editionUrls.contains(url)) return true;
                getPreferences(MODE_PRIVATE).edit().putString("edition", url).apply();
                return false;
            }
        });
        setContentView(game);
        game.loadUrl(gameUrl(getIntent()));
    }
    private void applyTheme(boolean dark) {
        int background = dark ? Color.rgb(20, 35, 30) : Color.rgb(247, 245, 237);
        getWindow().setStatusBarColor(background);
        getWindow().setNavigationBarColor(background);
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        game.setBackgroundColor(background);
    }
    // The app has no network permission, so the browser shows the website's report form.
    private void openReport(Uri form) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, form).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            android.util.Log.w("Matiz", "No browser can open the report form", e);
        }
    }
    private void shareImage(String payload) {
        try {
            JSONObject result = new JSONObject(payload);
            String image = result.getString("image");
            if (!image.startsWith("data:image/png;base64,") || image.length() > 4_000_000)
                throw new IOException("Invalid result image");
            byte[] png = Base64.decode(image.substring("data:image/png;base64,".length()), Base64.DEFAULT);
            File directory = new File(getCacheDir(), "shares");
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Could not prepare image cache");
            File[] older = directory.listFiles();
            if (older != null) for (File file : older) {
                if (file.getName().startsWith("matiz-") && file.lastModified() < System.currentTimeMillis() - 86_400_000L)
                    file.delete();
            }
            // Unique files keep an earlier chooser's attachment intact.
            File file = File.createTempFile("matiz-", ".png", directory);
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(png); }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".shares", file);
            Intent share = new Intent(Intent.ACTION_SEND);
            share.setType("image/png");
            share.putExtra(Intent.EXTRA_STREAM, uri);
            share.putExtra(Intent.EXTRA_TEXT, result.getString("text"));
            share.setClipData(ClipData.newUri(getContentResolver(), "Matiz", uri));
            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(share, null));
        } catch (Exception e) {
            android.util.Log.w("Matiz", "Could not share result image", e);
            game.evaluateJavascript("window.matizShareFailed && window.matizShareFailed()", null);
        }
    }
    private void chooseExportFile() {
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json").putExtra(Intent.EXTRA_TITLE, "matiz-" + LocalDate.now() + ".json");
        try {
            startActivityForResult(create, EXPORT_PROGRESS);
        } catch (ActivityNotFoundException e) {
            android.util.Log.w("Matiz", "No app can save files", e);
            exportFinished(false);
        }
    }
    // Android may recreate the app behind the file picker, so wait for the game before asking for its progress.
    private void exportProgress() {
        if (exportFile == null || !gameLoaded) return;
        Uri uri = exportFile;
        exportFile = null;
        game.evaluateJavascript("window.matizBackupText ? window.matizBackupText() : null", payload -> writeExport(uri, payload));
    }
    private void writeExport(Uri uri, String payload) {
        try {
            // A missing game page returns null. Leave the chosen file untouched in that case.
            Object backup = new JSONTokener(payload).nextValue();
            if (!(backup instanceof String)) throw new IOException("The game returned no progress");
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("Could not open the chosen file");
                out.write(((String) backup).getBytes(StandardCharsets.UTF_8));
            }
            exportFinished(true);
        } catch (Exception e) {
            android.util.Log.w("Matiz", "Could not export progress", e);
            exportFinished(false);
        }
    }
    private void exportFinished(boolean saved) {
        game.evaluateJavascript("window.matizBackupResult && window.matizBackupResult(" + saved + ")", null);
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (request == IMPORT_PROGRESS && importCallback != null) {
            importCallback.onReceiveValue(uri == null ? null : new Uri[] { uri });
            importCallback = null;
        } else if (request == EXPORT_PROGRESS && uri != null) {
            exportFile = uri;
            exportProgress();
        }
    }
    private String gameUrl(Intent intent) {
        Uri link = intent.getData();
        if (link != null && "https".equals(link.getScheme()) && BuildConfig.CHALLENGE_HOST.equals(link.getHost()) &&
                link.getPath() != null && link.getPath().startsWith(BuildConfig.CHALLENGE_PATH)) {
            String route = link.getPath().substring(BuildConfig.CHALLENGE_PATH.length());
            String edition = ASSET_ROOT + route + "index.html";
            if (editionUrls.contains(edition)) {
                getPreferences(MODE_PRIVATE).edit().putString("edition", edition).apply();
                return edition + (link.getEncodedQuery() == null ? "" : "?" + link.getEncodedQuery());
            }
        }
        String lastEdition = getPreferences(MODE_PRIVATE).getString("edition", DEFAULT_GAME);
        return editionUrls.contains(lastEdition) ? lastEdition : DEFAULT_GAME;
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        game.loadUrl(gameUrl(intent));
    }
    @Override public void onBackPressed() {
        game.evaluateJavascript("window.matizBack ? window.matizBack() : false", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }
}
