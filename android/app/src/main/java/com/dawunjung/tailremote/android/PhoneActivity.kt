package com.dawunjung.tailremote.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.os.PowerManager
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.view.updatePadding
import com.dawunjung.tailremote.android.databinding.ActivitySettingsBinding
import com.dawunjung.tailremote.android.databinding.RowNoticeBinding
import com.dawunjung.tailremote.android.databinding.RowSettingBinding
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.snackbar.Snackbar
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter

/** The switch that lets this phone be controlled, what is still missing for it, and who is connected. */
class PhoneActivity : AppCompatActivity() {
    private lateinit var binding: ActivitySettingsBinding
    private val notify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { show() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) // the access code is on it
        fillWindow()
        binding.toolbar.setTitle(R.string.phone_host)
        binding.toolbar.setNavigationOnClickListener { finish() }
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    private var asked: String? = null
    override fun dispatchTouchEvent(event: MotionEvent) = TapGuard.swallows(event) || super.dispatchTouchEvent(event)

    override fun onResume() {
        super.onResume()
        show()
        if (Build.VERSION.SDK_INT >= 33) {
            PhoneHost.onChange = ::show
            PhoneHost.instance?.changed() // the notification may have just been allowed
        }
    }

    override fun onPause() {
        if (Build.VERSION.SDK_INT >= 33) PhoneHost.onChange = null
        super.onPause()
    }

    private fun show() {
        binding.list.removeAllViews()
        if (Build.VERSION.SDK_INT < 33) return note(R.string.phone_old_android)
        val host = PhoneHost.instance
        val switch = MaterialSwitch(this).apply {
            isChecked = Settings.phoneHost
            isClickable = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        row(getString(R.string.phone_allow), getString(R.string.phone_allow_body), switch) {
            Settings.phoneHost = !Settings.phoneHost
            if (Settings.phoneHost) notify.launch(Manifest.permission.POST_NOTIFICATIONS) else host?.turnOff()
            show()
        }.isSelected = Settings.phoneHost
        // The question may appear right under a finger that was about to press something else.
        if (host?.asking?.id != asked) { asked = host?.asking?.id; TapGuard.arm() }
        host?.asking?.let { ask ->
            val row = RowNoticeBinding.inflate(layoutInflater, binding.list, true)
            row.root.setCardBackgroundColor(getColor(R.color.primary_container))
            for (view in listOf(row.title, row.body)) view.setTextColor(getColor(R.color.on_primary_container))
            row.title.text = getString(R.string.phone_ask, ask.name)
            row.body.text = getString(R.string.phone_ask_body, ask.number)
            row.action.setText(R.string.phone_ask_yes)
            row.action.filterTouchesWhenObscured = true
            row.action.setOnClickListener { host.answer(ask.id, true) }
            row(getString(R.string.phone_ask_no), "") { host.answer(ask.id, false) }
        }
        if (Settings.phoneHost) {
            if (host == null) {
                row(R.string.phone_access, R.string.phone_access_body) { open(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                row(R.string.phone_restricted, R.string.phone_restricted_body) { open(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri())) }
            }
            if (!PhoneHost.canTell(this)) row(R.string.phone_silent, R.string.phone_silent_body) {
                open(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName))
            }
            if (!getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)) row(R.string.phone_battery, R.string.phone_battery_body) {
                @SuppressLint("BatteryLife") // Being reachable is the whole purpose here, and Doze cuts the network.
                val ask = Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:$packageName".toUri())
                open(ask)
            }
            val link = host?.link
            if (host?.isTaken == true) row(R.string.phone_taken, R.string.phone_taken_body) { open(Intent(android.provider.Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS)) }
            else if (host != null && link == null) row(R.string.phone_tailscale, R.string.phone_tailscale_body) { Tailscale.open(this) }
            if (host != null && link != null) {
                row(R.string.phone_link, R.string.phone_link_body) {}.isClickable = false
                binding.list.addView(code(link))
                row(link.substringBefore("/T/"), getString(R.string.copy)) { copy(link) }
                row(R.string.phone_new_code, R.string.phone_new_code_body) { host.newCode() }
                val viewer = host.viewerAddress
                if (viewer == null) note(R.string.phone_nobody)
                else row(getString(R.string.phone_viewer, viewer), getString(R.string.phone_end)) { host.endViewer() }
            }
        }
        note(R.string.phone_limits)
    }

    private fun open(intent: Intent) { runCatching { startActivity(intent) } }

    private fun copy(link: String) {
        // Marked as a secret, so that Android's preview does not show the access code.
        val clip = ClipData.newPlainText("", link).apply { description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) } }
        getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
        Snackbar.make(binding.root, R.string.phone_copied, Snackbar.LENGTH_SHORT).show()
    }

    private fun code(link: String): View {
        val cells = QRCodeWriter().encode(link, BarcodeFormat.QR_CODE, 0, 0)
        val picture = Bitmap.createBitmap(cells.width, cells.height, Bitmap.Config.RGB_565)
        for (x in 0 until cells.width) for (y in 0 until cells.height) picture.setPixel(x, y, if (cells[x, y]) Color.BLACK else Color.WHITE)
        val side = binding.root.dp(224)
        return ImageView(this).apply {
            setImageDrawable(android.graphics.drawable.BitmapDrawable(resources, picture).apply { isFilterBitmap = false })
            contentDescription = getString(R.string.phone_link)
            layoutParams = LinearLayout.LayoutParams(side, side).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(8); bottomMargin = dp(8) }
        }
    }

    private fun note(text: Int) = binding.list.addView(TextView(this).apply {
        setText(text)
        setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyMedium)
        setTextColor(getColor(R.color.on_surface_variant))
        setPadding(dp(16), dp(12), dp(16), dp(12))
    })

    private fun row(title: Int, body: Int, action: () -> Unit) = row(getString(title), getString(body), null, action)

    private fun row(title: String, body: String, control: View? = null, action: () -> Unit): View {
        val row = RowSettingBinding.inflate(layoutInflater, binding.list, true)
        row.title.text = title
        row.body.text = body
        row.body.isVisible = body.isNotEmpty()
        control?.let { row.root.addView(it, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)) }
        row.root.setOnClickListener { action() }
        return row.root
    }
}
