package ai.tgcloud.luna.tv;

import android.app.Activity;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Shows the player for televisions, /tv.html of the hosting, and gives it what
 * a page cannot have: the Back and media keys, the keyboard, a screen that
 * stays on. The page's side is tv/src/remote.js.
 */
public class MainActivity extends Activity {
    /** What the page is built for (tv/build.mjs). */
    private static final int OLDEST_CHROME = 68;

    /** A page that falls over again within this time waits for OK. */
    private static final long CRASH_PAUSE_MS = 60_000;

    private FrameLayout root;
    private WebView web;
    private View message;
    private TextView title;
    private TextView text;
    private Button retry;
    private boolean ready;
    private boolean failed;
    private long lastCrash = -CRASH_PAUSE_MS;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(12, 10, 20));
        setContentView(root);
        createWeb();
        createMessage();
        if (chromeVersion() < OLDEST_CHROME) say(R.string.old_title, R.string.old_text, false);
        else load();
    }

    private void createWeb() {
        // A test build (tv/android/build.mjs, LUNA_ORIGIN) can be looked into by test.mjs.
        if (getString(R.string.origin).startsWith("http:")) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(12, 10, 20));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setNeedInitialFocus(false); // The page itself knows what comes first.
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true); // YouTube keeps its choices there.
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public Bitmap getDefaultVideoPoster() {
                // Without this a grey play button flashes before every clip.
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            }
        });
        // Frames inside the page (YouTube) can call this too, so it may hold nothing that matters.
        web.addJavascriptInterface(new Bridge(), "lunaAndroid");
        root.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.requestFocus();
    }

    private void createMessage() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.rgb(12, 10, 20));
        int side = Math.round(120 * getResources().getDisplayMetrics().density);
        box.setPadding(side, 0, side, 0);
        title = new TextView(this);
        title.setTextSize(30);
        title.setTextColor(Color.WHITE);
        title.setGravity(Gravity.CENTER);
        text = new TextView(this);
        text.setTextSize(18);
        text.setTextColor(Color.rgb(201, 196, 220));
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, side / 8, 0, side / 5);
        retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View view) {
                load();
            }
        });
        box.addView(title);
        box.addView(text);
        box.addView(retry, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.setVisibility(View.GONE);
        message = box;
        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private int chromeVersion() {
        Matcher version = Pattern.compile("Chrome/(\\d+)").matcher(web.getSettings().getUserAgentString());
        return version.find() ? Integer.parseInt(version.group(1)) : 0;
    }

    private void load() {
        ready = false;
        failed = false;
        web.loadUrl(getString(R.string.origin) + "/tv.html");
    }

    private void say(int heading, int words, boolean canRetry) {
        title.setText(heading);
        text.setText(words);
        retry.setVisibility(canRetry ? View.VISIBLE : View.GONE);
        message.setVisibility(View.VISIBLE);
        // It stays behind the message: a page that loads unseen gets a wrong size in some versions.
        web.setFocusable(false);
        if (canRetry) retry.requestFocus();
    }

    /** Runs only in the player: never in a half-loaded or an error page. */
    private void tell(String call) {
        if (ready) web.evaluateJavascript("window.lunaTv&&lunaTv." + call, null);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
        String name = mediaName(event.getKeyCode());
        if (name != null && ready) {
            // Holding a key winds on; it must not skip track after track.
            boolean winds = name.equals("forward") || name.equals("rewind");
            if (down && (winds || event.getRepeatCount() == 0)) tell("media('" + name + "')");
            return true;
        }
        if (event.getKeyCode() == KeyEvent.KEYCODE_DPAD_CENTER && message.getVisibility() != View.VISIBLE) {
            // One OK for the page, whichever key the remote sends.
            return super.dispatchKeyEvent(new KeyEvent(event.getDownTime(), event.getEventTime(), event.getAction(),
                    KeyEvent.KEYCODE_ENTER, event.getRepeatCount(), event.getMetaState(), event.getDeviceId(),
                    event.getScanCode(), event.getFlags(), event.getSource()));
        }
        return super.dispatchKeyEvent(event);
    }

    private static String mediaName(int code) {
        switch (code) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK: return "toggle";
            case KeyEvent.KEYCODE_MEDIA_PLAY: return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_STOP: return "pause";
            case KeyEvent.KEYCODE_MEDIA_NEXT: return "next";
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS: return "previous";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return "forward";
            case KeyEvent.KEYCODE_MEDIA_REWIND: return "rewind";
            default: return null;
        }
    }

    @Override
    public void onBackPressed() {
        if (ready) tell("back()");
        else finish();
    }

    @Override
    protected void onStop() {
        // The music plays as a clip of YouTube, which may not go on without its picture.
        tell("media('pause')");
        web.onPause();
        super.onStop();
    }

    @Override
    protected void onStart() {
        super.onStart();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return !url.startsWith(getString(R.string.origin) + "/"); // A television has no other browser to go to.
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) fail();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) fail();
        }

        private void fail() {
            failed = true;
            ready = false;
            say(R.string.offline_title, R.string.offline_text, true);
        }

        // Called since Android 8. Without it a television short of memory would close the app.
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            root.removeView(view);
            view.destroy();
            createWeb();
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            long now = SystemClock.elapsedRealtime();
            boolean again = now - lastCrash < CRASH_PAUSE_MS;
            lastCrash = now;
            if (again) fail();
            else load();
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            ready = false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (failed) return;
            ready = true;
            web.setFocusable(true);
            web.requestFocus();
            message.setVisibility(View.GONE);
        }
    }

    private final class Bridge {
        @JavascriptInterface
        public void exit() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    finish();
                }
            });
        }

        @JavascriptInterface
        public void setPlaying(final boolean playing) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (playing) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void showKeyboard() {
            keyboard(true);
        }

        @JavascriptInterface
        public void hideKeyboard() {
            keyboard(false);
        }

        private void keyboard(final boolean shown) {
            // A moment later: the page has just made the field writable, and WebView must know it first.
            web.postDelayed(new Runnable() {
                @Override
                public void run() {
                    InputMethodManager input = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (shown) input.showSoftInput(web, 0);
                    else input.hideSoftInputFromWindow(web.getWindowToken(), 0);
                }
            }, 100);
        }
    }
}
