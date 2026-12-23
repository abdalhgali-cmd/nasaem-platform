package com.nasaemalharamain.app;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Opens a file the app downloaded with the customer's session (visa, ticket,
 * invoice) in the phone's own viewer: the WebView cannot show a PDF.
 *
 * The bytes are written to this app's private cache and handed over with a
 * one-off read permission. Nothing goes to shared storage, and the previous
 * file is removed every time another is opened and when the app starts.
 */
@CapacitorPlugin(name = "FileViewer")
public class FileViewerPlugin extends Plugin {

    private static final String FOLDER = "opened-files";

    @Override
    public void load() {
        clear(getContext());
    }

    @PluginMethod
    public void open(PluginCall call) {
        String data = call.getString("data");
        String mime = call.getString("mimeType", "application/octet-stream");
        if (data == null || data.isEmpty()) {
            call.reject("الملف فارغ", "EMPTY_FILE");
            return;
        }
        try {
            Uri uri = store(getContext(), call.getString("name", "file"), Base64.decode(data, Base64.DEFAULT));
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(view);
            call.resolve();
        } catch (ActivityNotFoundException error) {
            call.reject("لا يوجد في هاتفك تطبيق يفتح هذا النوع من الملفات. ثبّت قارئ PDF ثم أعد المحاولة.", "NO_VIEWER");
        } catch (IOException | IllegalArgumentException error) {
            call.reject("تعذر فتح الملف", "OPEN_FAILED");
        }
    }

    static void clear(Context context) {
        File[] files = new File(context.getCacheDir(), FOLDER).listFiles();
        if (files == null) return;
        for (File file : files) file.delete();
    }

    static Uri store(Context context, String name, byte[] bytes) throws IOException {
        File folder = new File(context.getCacheDir(), FOLDER);
        clear(context);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("cache");
        // A name only, never a path.
        String safe = name.replaceAll("[^\\p{L}\\p{N}._ -]", "_").replaceAll("^\\.+", "_");
        File file = new File(folder, safe.isEmpty() ? "file" : safe);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        return FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
    }
}
