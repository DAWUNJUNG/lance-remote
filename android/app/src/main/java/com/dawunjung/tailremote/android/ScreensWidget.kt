package com.dawunjung.tailremote.android

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.SizeF
import android.widget.RemoteViews

/** A button on the home screen that opens the screens chosen in [WidgetActivity], one or several. */
class ScreensWidget : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) drawAll(context)
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
        val screens = intent.getStringArrayListExtra(SCREENS)
        if (intent.action == PLACED && id != 0 && screens != null) set(context, id, screens)
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = ids.forEach { render(context, it) }

    override fun onDeleted(context: Context, ids: IntArray) = ids.forEach { Settings.setWidget(it, null) }

    companion object {
        const val OPEN = "com.dawunjung.tailremote.android.OPEN_WIDGET"
        /** In front of the one line of a widget that says where its screens go; see [Arrangement.write]. */
        const val PLAN = "=\n"
        private const val PLACED = "com.dawunjung.tailremote.android.WIDGET_PLACED"
        private const val SCREENS = "screens"

        fun set(context: Context, id: Int, widget: List<String>) {
            Settings.setWidget(id, widget)
            render(context, id)
        }

        /**
         * An update of the app empties its widgets, and Android asks only once for new content. A home screen that
         * misses the answer would show the app's name from then on, so they are drawn again whenever there is a chance.
         */
        fun drawAll(context: Context) {
            runCatching { AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, ScreensWidget::class.java)).forEach { render(context, it) } }
        }

        fun isOurs(context: Context, id: Int) =
            AppWidgetManager.getInstance(context).getAppWidgetInfo(id)?.provider == ComponentName(context, ScreensWidget::class.java)

        fun canPlace(context: Context) = AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported

        /** The home screen asks the person and then tells which number the new widget has. */
        fun place(context: Context, widget: List<String>) {
            val placed = Intent(PLACED, null, context, ScreensWidget::class.java).putStringArrayListExtra(SCREENS, ArrayList(widget))
            // Mutable, because Android writes the number into it.
            val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            AppWidgetManager.getInstance(context).requestPinAppWidget(ComponentName(context, ScreensWidget::class.java), null,
                PendingIntent.getBroadcast(context, 0, placed, PendingIntent.FLAG_UPDATE_CURRENT or mutable))
        }

        private fun render(context: Context, id: Int) {
            val widget = Settings.widget(id)
            val open = PendingIntent.getActivity(context, id, Intent(OPEN, null, context, MainActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            fun views(layout: Int) = RemoteViews(context.packageName, layout).apply {
                setTextViewText(R.id.name, widget?.first()?.trim() ?: context.getString(R.string.app_name))
                setImageViewResource(R.id.icon, if ((widget?.count { !it.startsWith(PLAN) } ?: 0) > 2) R.drawable.ic_split else R.drawable.ic_computer)
                setOnClickPendingIntent(android.R.id.background, open)
            }
            AppWidgetManager.getInstance(context).updateAppWidget(id,
                if (Build.VERSION.SDK_INT >= 31) RemoteViews(mapOf(SizeF(40f, 40f) to views(R.layout.widget_small), SizeF(130f, 40f) to views(R.layout.widget_wide)))
                else views(R.layout.widget_small))
        }
    }
}
