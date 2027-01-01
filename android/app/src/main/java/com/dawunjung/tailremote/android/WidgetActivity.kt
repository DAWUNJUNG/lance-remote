package com.dawunjung.tailremote.android

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import com.dawunjung.tailremote.android.databinding.ActivitySettingsBinding
import com.dawunjung.tailremote.android.databinding.RowSettingBinding
import com.google.android.material.button.MaterialButton
import com.google.android.material.checkbox.MaterialCheckBox
import kotlinx.coroutines.launch

/** Which screens a widget opens together. The home screen starts it with the widget's number, the app without one. */
class WidgetActivity : AppCompatActivity() {
    private lateinit var binding: ActivitySettingsBinding
    private lateinit var rows: LinearLayout
    private lateinit var name: EditText
    private lateinit var save: MaterialButton
    private var id = 0

    /** As in [Settings.layout], in the order they were chosen. */
    private val picked = LinkedHashSet<String>()
    private val displays = HashMap<HostAddress, List<DisplayInfo>>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED) // Leaving without saving takes a new widget away again.
        id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
        if (id != 0 && !ScreensWidget.isOurs(this, id)) return finish()
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        fillWindow()
        binding.toolbar.setTitle(R.string.widget_name)
        binding.toolbar.setNavigationOnClickListener { finish() }
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        val hosts = Settings.hosts
        if (hosts.isEmpty()) {
            text(R.string.widget_no_computer)
            button(R.string.add_computer) { startActivity(Intent(this, MainActivity::class.java)); finish() }
            return
        }
        val before = Settings.widget(id)
        val known = hosts.map { it.address.origin }
        picked += (savedInstanceState?.getStringArrayList(PICKED) ?: before?.drop(1) ?: intent.getStringArrayListExtra(PICKED).orEmpty())
            .filter { it.substringBefore('\n') in known }

        text(R.string.widget_pick)
        rows = add(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL })
        text(R.string.widget_label)
        name = add(EditText(this).apply {
            id = android.R.id.edit // or a turned phone would forget the text
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_DONE
            contentDescription = getString(R.string.widget_label)
            // A name of its own stays; otherwise the field says what the widget will be called.
            if (savedInstanceState == null && before?.first()?.startsWith('\n') == false) setText(before.first())
        }).apply { (layoutParams as LinearLayout.LayoutParams).setMargins(dp(12), 0, dp(12), 0) }
        save = button(if (id == 0) R.string.widget_add else R.string.save) { done() }
        render()
        for (host in hosts) lifecycleScope.launch {
            displays[host.address] = HostClient.status(host.address)?.displays ?: return@launch
            render()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList(PICKED, ArrayList(picked))
    }

    private fun render() {
        rows.removeAllViews()
        marks.clear()
        for (host in Settings.hosts) {
            val monitors = displays[host.address].orEmpty()
            val platform = ComputerList.platformName(host.platform)
            row(entry(host), host.name, if (monitors.size > 1) getString(R.string.widget_last_monitor) else platform)
            if (monitors.size > 1) for (display in monitors) row(entry(host, display.id), label(host, display.id), display.name.ifEmpty { platform })
            // Chosen before, but the computer is off or the monitor unplugged: it can still be taken out.
            for (gone in picked.filter { it.startsWith(entry(host)) && it != entry(host) && (monitors.size < 2 || monitors.none { display -> it == entry(host, display.id) }) })
                row(gone, host.name, getString(R.string.widget_monitor_away))
        }
        mark()
    }

    private val marks = ArrayList<() -> Unit>()

    private fun mark() {
        marks.forEach { it() }
        name.hint = title(picked)
        save.isEnabled = picked.isNotEmpty()
    }

    private fun row(entry: String, title: String, body: String?) {
        val row = RowSettingBinding.inflate(layoutInflater, rows, true)
        row.title.text = title
        row.body.text = body
        row.body.isVisible = body != null
        val box = MaterialCheckBox(this).apply {
            isClickable = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        row.root.addView(box, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        marks += {
            box.isChecked = entry in picked
            row.root.isSelected = box.isChecked
            row.root.isEnabled = box.isChecked || picked.size < MAX
            row.root.alpha = if (row.root.isEnabled) 1f else .4f
        }
        row.root.setOnClickListener {
            if (!picked.remove(entry)) picked += entry
            mark()
        }
    }

    private fun label(host: SavedHost, display: String): String {
        val index = displays[host.address].orEmpty().indexOfFirst { it.id == display }
        return if (index >= 0) "${host.name} · ${index + 1}" else host.name
    }

    private fun title(entries: Collection<String>) = entries.mapNotNull { entry ->
        val (origin, display) = entry.split('\n', limit = 2)
        Settings.hosts.firstOrNull { it.address.origin == origin }?.let { label(it, display) }
    }.distinct().joinToString(", ")

    private fun done() {
        val widget = listOf(HostInfo.cleanName(name.text.toString()) ?: "\n${title(picked)}") + picked
        if (id == 0) ScreensWidget.place(this, widget) else {
            ScreensWidget.set(this, id, widget)
            setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
        }
        finish()
    }

    private fun dp(value: Int) = binding.root.dp(value)

    private fun <T : View> add(view: T): T = view.also {
        binding.list.addView(it, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }

    private fun text(content: Int) = add(TextView(this).apply {
        setText(content)
        setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyMedium)
        setTextColor(getColor(R.color.on_surface_variant))
        setPadding(dp(16), dp(12), dp(16), dp(4))
    })

    private fun button(content: Int, action: () -> Unit) = add(MaterialButton(this).apply {
        setText(content)
        minHeight = dp(52)
        setOnClickListener { action() }
    }).apply { (layoutParams as LinearLayout.LayoutParams).setMargins(dp(16), dp(16), dp(16), 0) }

    companion object {
        private const val MAX = 4
        private const val PICKED = "picked"

        fun entry(host: SavedHost, display: String = "") = "${host.address.origin}\n$display"

        /** For a new widget, with [host] already chosen. */
        fun start(activity: Activity, host: SavedHost? = null) =
            activity.startActivity(Intent(activity, WidgetActivity::class.java).putStringArrayListExtra(PICKED, ArrayList(listOfNotNull(host).map { entry(it) })))
    }
}
