package com.nasaemalharamain.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import android.content.Context;
import android.net.Uri;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;

/** Runs on an emulator (android-apk.yml): the file handed to the viewer. */
@RunWith(AndroidJUnit4.class)
public class FileViewerInstrumentedTest {

    private static byte[] read(Context context, Uri uri) throws Exception {
        try (InputStream in = context.getContentResolver().openInputStream(uri)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n = in.read(buffer); n > 0; n = in.read(buffer)) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    @Test
    public void fileIsReadableThroughTheProviderAndThePreviousOneIsRemoved() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        byte[] pdf = "%PDF-1.4 synthetic".getBytes("UTF-8");
        Uri first = FileViewerPlugin.store(context, "../تأشيرة.pdf", pdf);
        assertEquals("content", first.getScheme());
        assertEquals("application/pdf", context.getContentResolver().getType(first));
        assertArrayEquals(pdf, read(context, first));
        assertFalse("never outside its folder", first.toString().contains(".."));

        FileViewerPlugin.store(context, "second.pdf", pdf);
        assertEquals(1, new File(context.getCacheDir(), "opened-files").listFiles().length);
        FileViewerPlugin.clear(context);
        assertEquals(0, new File(context.getCacheDir(), "opened-files").listFiles().length);
    }
}
