package com.tapecut.providerqa;

import android.database.Cursor;
import android.database.MatrixCursor;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract.Root;
import android.provider.DocumentsProvider;
import android.util.Log;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public final class FailingDocuments extends DocumentsProvider {
    private static final String ROOT = "failure-root";
    private static final String SENTINEL = "existing-write-target";
    private static final String[] ROOT_COLUMNS = {
        Root.COLUMN_ROOT_ID, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_TITLE, Root.COLUMN_FLAGS,
        Root.COLUMN_ICON, Root.COLUMN_AVAILABLE_BYTES, Root.COLUMN_MIME_TYPES
    };
    private static final String[] DOCUMENT_COLUMNS = {
        Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
        Document.COLUMN_FLAGS, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED
    };
    private File sentinel;

    @Override public boolean onCreate() {
        File files = getContext().getFilesDir();
        sentinel = new File(files, "protected-original");
        File initialized = new File(files, "provider-initialized");
        try {
            if (!initialized.exists()) {
                Files.write(sentinel.toPath(), "Preexisting QA document.\n".getBytes(StandardCharsets.UTF_8));
                if (!initialized.createNewFile()) return false;
            }
            return true;
        } catch (IOException failure) {
            Log.e("TapeCutProviderQA", "Could not initialize the test file", failure);
            return false;
        }
    }

    @Override public Cursor queryRoots(String[] projection) {
        MatrixCursor cursor = new MatrixCursor(projection == null ? ROOT_COLUMNS : projection);
        MatrixCursor.RowBuilder row = cursor.newRow();
        row.add(Root.COLUMN_ROOT_ID, ROOT);
        row.add(Root.COLUMN_DOCUMENT_ID, ROOT);
        row.add(Root.COLUMN_TITLE, "TapeCut QA Failing Destination");
        row.add(Root.COLUMN_FLAGS, Root.FLAG_SUPPORTS_CREATE | Root.FLAG_LOCAL_ONLY);
        row.add(Root.COLUMN_ICON, android.R.drawable.ic_menu_save);
        row.add(Root.COLUMN_AVAILABLE_BYTES, 1_073_741_824L);
        row.add(Root.COLUMN_MIME_TYPES, "audio/*");
        return cursor;
    }

    @Override public Cursor queryDocument(String id, String[] projection) throws FileNotFoundException {
        MatrixCursor cursor = new MatrixCursor(projection == null ? DOCUMENT_COLUMNS : projection);
        if (ROOT.equals(id)) addRoot(cursor);
        else if (SENTINEL.equals(id) && sentinel.isFile()) addSentinel(cursor);
        else throw new FileNotFoundException(id);
        return cursor;
    }

    @Override public Cursor queryChildDocuments(String parent, String[] projection, String sortOrder)
        throws FileNotFoundException {
        if (!ROOT.equals(parent)) throw new FileNotFoundException(parent);
        MatrixCursor cursor = new MatrixCursor(projection == null ? DOCUMENT_COLUMNS : projection);
        if (sentinel.isFile()) addSentinel(cursor);
        return cursor;
    }

    @Override public String createDocument(String parent, String mimeType, String displayName)
        throws FileNotFoundException {
        if (!ROOT.equals(parent) || !sentinel.isFile()) throw new FileNotFoundException(parent);
        // A deliberately misbehaving provider returns an existing ID so accidental client deletes
        // are observable against a known preexisting test document.
        Log.i("TapeCutProviderQA", "CREATE_REUSED_EXISTING " + mimeType + " " + displayName);
        return SENTINEL;
    }

    @Override public ParcelFileDescriptor openDocument(String id, String mode, CancellationSignal signal)
        throws FileNotFoundException {
        if (!SENTINEL.equals(id) || !sentinel.isFile()) throw new FileNotFoundException(id);
        if (!mode.contains("w")) return ParcelFileDescriptor.open(sentinel, ParcelFileDescriptor.MODE_READ_ONLY);
        Log.i("TapeCutProviderQA", "WRITE_DENIED " + mode);
        try {
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createReliablePipe();
            pipe[0].closeWithError("Intentional destination write failure");
            return pipe[1];
        } catch (IOException failure) {
            throw new FileNotFoundException("Intentional destination write failure");
        }
    }

    @Override public void deleteDocument(String id) throws FileNotFoundException {
        if (!SENTINEL.equals(id)) throw new FileNotFoundException(id);
        Log.e("TapeCutProviderQA", "UNEXPECTED_DELETE existing-write-target");
        if (!sentinel.delete()) throw new FileNotFoundException(id);
    }

    private void addRoot(MatrixCursor cursor) {
        MatrixCursor.RowBuilder row = cursor.newRow();
        row.add(Document.COLUMN_DOCUMENT_ID, ROOT);
        row.add(Document.COLUMN_DISPLAY_NAME, "TapeCut QA Failing Destination");
        row.add(Document.COLUMN_MIME_TYPE, Document.MIME_TYPE_DIR);
        row.add(Document.COLUMN_FLAGS, Document.FLAG_DIR_SUPPORTS_CREATE);
        row.add(Document.COLUMN_SIZE, null);
    }

    private void addSentinel(MatrixCursor cursor) {
        MatrixCursor.RowBuilder row = cursor.newRow();
        row.add(Document.COLUMN_DOCUMENT_ID, SENTINEL);
        row.add(Document.COLUMN_DISPLAY_NAME, "Existing protected document.wav");
        row.add(Document.COLUMN_MIME_TYPE, "audio/wav");
        row.add(Document.COLUMN_FLAGS, Document.FLAG_SUPPORTS_WRITE | Document.FLAG_SUPPORTS_DELETE);
        row.add(Document.COLUMN_SIZE, sentinel.length());
        row.add(Document.COLUMN_LAST_MODIFIED, sentinel.lastModified());
    }
}
