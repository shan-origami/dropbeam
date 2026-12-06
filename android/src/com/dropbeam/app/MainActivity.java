package com.dropbeam.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Native shell for DropBeam.
 *
 * The app itself is the same React client that runs in the browser; this shell
 * hosts it in a WebView so it can be installed from an APK. On first launch you
 * enter the address of your DropBeam server (the Node process in server/), and
 * the shell remembers it. Files received in the app are saved through the
 * native bridge into the device's Downloads collection, and the file picker is
 * wired to the app's <input type="file"> so any file type can be sent.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "dropbeam";
    private static final String KEY_SERVER = "server";
    private static final int REQ_FILE = 4401;
    private static final int REQ_STORAGE = 4402;

    private static final int BG = Color.parseColor("#070b14");
    private static final int CARD = Color.parseColor("#111a2b");
    private static final int TEXT = Color.parseColor("#f4f6fc");
    private static final int MUTED = Color.parseColor("#8b97ad");
    private static final int ACCENT = Color.parseColor("#4f8cff");

    private FrameLayout root;
    private LinearLayout connectPanel;
    private ProgressBar progress;
    private EditText addressInput;
    private TextView statusLine;
    private WebView webView;

    private String serverUrl;
    private String hookSource;
    private ValueCallback<Uri[]> fileCallback;
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (getWindow() != null) getWindow().setStatusBarColor(BG);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.GONE);
        FrameLayout.LayoutParams progressParams =
                new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3));
        progressParams.gravity = Gravity.TOP;
        root.addView(progress, progressParams);

        connectPanel = buildConnectPanel();
        root.addView(
                connectPanel,
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);

        if (Build.VERSION.SDK_INT < 29
                && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                        != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                    new String[] {android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE);
        }
    }

    // -- first run screen ----------------------------------------------------

    private LinearLayout buildConnectPanel() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER_HORIZONTAL);
        panel.setPadding(dp(28), dp(28), dp(28), dp(28));

        TextView title = new TextView(this);
        title.setText("DropBeam");
        title.setTextColor(TEXT);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 34);
        title.setGravity(Gravity.CENTER);
        panel.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText("Send any file between your devices.\nEncrypted end-to-end.");
        subtitle.setTextColor(MUTED);
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setPadding(0, dp(8), 0, dp(28));
        panel.addView(subtitle);

        TextView label = new TextView(this);
        label.setText("DropBeam server address");
        label.setTextColor(MUTED);
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        label.setPadding(dp(2), 0, 0, dp(6));
        panel.addView(label);

        addressInput = new EditText(this);
        addressInput.setSingleLine(true);
        addressInput.setHint("http://192.168.1.20:3000");
        addressInput.setTextColor(TEXT);
        addressInput.setHintTextColor(MUTED);
        addressInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        addressInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addressInput.setBackgroundColor(CARD);
        addressInput.setPadding(dp(14), dp(14), dp(14), dp(14));
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = prefs.getString(KEY_SERVER, "");
        if (saved != null && saved.length() > 0) addressInput.setText(saved);
        LinearLayout.LayoutParams inputParams =
                new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        panel.addView(addressInput, inputParams);

        Button connect = new Button(this);
        connect.setText("Connect");
        connect.setAllCaps(false);
        connect.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        connect.setTextColor(Color.WHITE);
        connect.setBackgroundColor(ACCENT);
        LinearLayout.LayoutParams buttonParams =
                new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        buttonParams.topMargin = dp(14);
        connect.setOnClickListener(
                new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        openFromField();
                    }
                });
        panel.addView(connect, buttonParams);

        statusLine = new TextView(this);
        statusLine.setTextColor(MUTED);
        statusLine.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        statusLine.setGravity(Gravity.CENTER);
        statusLine.setPadding(0, dp(14), 0, 0);
        statusLine.setText("Run the DropBeam server on a computer both devices can reach.");
        panel.addView(statusLine);

        return panel;
    }

    private void openFromField() {
        String raw = addressInput.getText().toString().trim();
        if (raw.length() == 0) {
            statusLine.setText("Enter your DropBeam server address first.");
            return;
        }
        if (!raw.matches("^[a-zA-Z][a-zA-Z0-9+.\\-]*://.*")) raw = "http://" + raw;
        while (raw.endsWith("/")) raw = raw.substring(0, raw.length() - 1);
        Uri parsed = Uri.parse(raw);
        if (parsed.getHost() == null || parsed.getHost().length() == 0) {
            statusLine.setText("That does not look like a server address.");
            return;
        }
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_SERVER, raw).apply();
        statusLine.setText("Connecting to " + raw + " …");
        showWeb(raw);
    }

    // -- web view ------------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    private void showWeb(String url) {
        serverUrl = url;
        if (webView == null) {
            webView = new WebView(this);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setLoadWithOverviewMode(true);
            settings.setUseWideViewPort(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setUserAgentString(settings.getUserAgentString() + " DropBeamApp/1.0");

            webView.setWebViewClient(
                    new WebViewClient() {
                        @Override
                        public void onPageFinished(WebView view, String pageUrl) {
                            progress.setVisibility(View.GONE);
                            injectHook(view);
                        }

                        @Override
                        public boolean shouldOverrideUrlLoading(
                                WebView view, WebResourceRequest request) {
                            Uri target = request.getUrl();
                            String host = target.getHost();
                            String roomHost = serverUrl == null ? null : Uri.parse(serverUrl).getHost();
                            if (host != null && roomHost != null && host.equalsIgnoreCase(roomHost)) {
                                return false;
                            }
                            try {
                                startActivity(new Intent(Intent.ACTION_VIEW, target));
                            } catch (Exception ignored) {
                                // No browser available; keep the request in the WebView.
                                return false;
                            }
                            return true;
                        }

                        @Override
                        public void onReceivedError(
                                WebView view, WebResourceRequest request, WebResourceError error) {
                            if (request.isForMainFrame()) {
                                String reason = String.valueOf(error.getDescription());
                                showConnectError(reason);
                            }
                        }
                    });

            webView.setWebChromeClient(
                    new WebChromeClient() {
                        @Override
                        public void onProgressChanged(WebView view, int value) {
                            progress.setProgress(value);
                            progress.setVisibility(value >= 100 ? View.GONE : View.VISIBLE);
                        }

                        @Override
                        public boolean onShowFileChooser(
                                WebView view,
                                ValueCallback<Uri[]> callback,
                                FileChooserParams params) {
                            if (fileCallback != null) {
                                fileCallback.onReceiveValue(null);
                                fileCallback = null;
                            }
                            fileCallback = callback;
                            try {
                                startActivityForResult(params.createIntent(), REQ_FILE);
                            } catch (Exception error) {
                                fileCallback = null;
                                toast("No file picker available on this device");
                                return false;
                            }
                            return true;
                        }
                    });

            webView.addJavascriptInterface(new Bridge(), "DropBeamNative");
            root.addView(
                    webView,
                    0,
                    new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT));
        } else {
            webView.setVisibility(View.VISIBLE);
        }
        connectPanel.setVisibility(View.GONE);
        progress.setProgress(0);
        progress.setVisibility(View.VISIBLE);
        webView.loadUrl(url);
    }

    private void showConnectError(String reason) {
        if (webView != null) webView.setVisibility(View.GONE);
        connectPanel.setVisibility(View.VISIBLE);
        progress.setVisibility(View.GONE);
        statusLine.setText("Could not reach the server: " + reason);
    }

    private void injectHook(WebView view) {
        if (hookSource == null) hookSource = readHook();
        if (hookSource.length() == 0) return;
        view.evaluateJavascript(hookSource, null);
    }

    private String readHook() {
        InputStream input = null;
        try {
            input = getResources().openRawResource(R.raw.download_hook);
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int read;
            while ((read = input.read(chunk)) > 0) buffer.write(chunk, 0, read);
            return buffer.toString("UTF-8");
        } catch (Exception error) {
            return "";
        } finally {
            if (input != null) {
                try {
                    input.close();
                } catch (Exception ignored) {
                    // nothing to do
                }
            }
        }
    }

    // -- activity plumbing ---------------------------------------------------

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback == null) return;
            Uri[] result =
                    WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            fileCallback.onReceiveValue(result);
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.setWebChromeClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    // -- helpers -------------------------------------------------------------

    private int dp(int value) {
        float density = getResources().getDisplayMetrics().density;
        return Math.round(value * density);
    }

    private void toast(final String message) {
        ui.post(
                new Runnable() {
                    @Override
                    public void run() {
                        Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
                    }
                });
    }

    private static String safeName(String name) {
        String cleaned = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\u0000-\\u001f]", "_").trim();
        if (cleaned.length() == 0) cleaned = "download";
        if (cleaned.length() > 120) cleaned = cleaned.substring(cleaned.length() - 120);
        return cleaned;
    }

    /** Called from the injected script to stream a received file to Downloads. */
    private class Bridge {
        private OutputStream stream;
        private Uri mediaUri;
        private String fileName = "download";
        private long written;

        @JavascriptInterface
        public synchronized void begin(String name, String mime) {
            closeStream(false);
            fileName = safeName(name);
            String type = mime == null || mime.length() == 0 ? "application/octet-stream" : mime;
            written = 0;
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, type);
                    values.put(
                            MediaStore.MediaColumns.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS + "/DropBeam");
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    Uri uri =
                            getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new IllegalStateException("Downloads unavailable");
                    mediaUri = uri;
                    stream = getContentResolver().openOutputStream(uri, "w");
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) dir = getFilesDir();
                    if (!dir.exists()) dir.mkdirs();
                    stream = new FileOutputStream(new File(dir, fileName));
                }
            } catch (Exception error) {
                stream = null;
                toast("Could not save " + fileName);
            }
        }

        @JavascriptInterface
        public synchronized boolean chunk(String base64) {
            if (stream == null) return false;
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                stream.write(bytes);
                written += bytes.length;
                return true;
            } catch (Exception error) {
                closeStream(true);
                return false;
            }
        }

        @JavascriptInterface
        public synchronized void end() {
            closeStream(true);
        }

        @JavascriptInterface
        public synchronized void abort() {
            closeStream(false);
        }

        private void closeStream(boolean keep) {
            if (stream != null) {
                try {
                    stream.flush();
                    stream.close();
                } catch (Exception ignored) {
                    keep = false;
                }
                stream = null;
            }
            if (mediaUri != null) {
                try {
                    if (Build.VERSION.SDK_INT >= 29) {
                        if (keep) {
                            ContentValues done = new ContentValues();
                            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                            getContentResolver().update(mediaUri, done, null, null);
                        } else {
                            getContentResolver().delete(mediaUri, null, null);
                        }
                    }
                } catch (Exception ignored) {
                    // The file simply keeps its pending state.
                }
                mediaUri = null;
            }
            if (keep && written > 0) {
                toast("Saved " + fileName + " to Downloads");
            }
            written = 0;
        }
    }
}
