package com.dawunjung.tailremote.android

import android.app.Activity
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.core.view.ViewCompat
import androidx.core.view.isVisible
import androidx.core.widget.NestedScrollView
import com.dawunjung.tailremote.android.databinding.RowSettingBinding
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import com.google.android.material.radiobutton.MaterialRadioButton

/**
 * Everything the app asks or offers comes up from the bottom: it follows the finger, rides above the
 * keyboard, and a pull down closes it. [keepKeyboard] leaves the phone's keyboard open underneath.
 */
class Sheet(private val activity: Activity, title: String? = null, keepKeyboard: Boolean = false) : BottomSheetDialog(activity) {
    val content = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(8), dp(4), dp(8), dp(12))
    }

    var onClosed: () -> Unit = {}

    init {
        val scroll = NestedScrollView(activity).apply { addView(content) }
        setContentView(scroll)
        content.addView(com.google.android.material.bottomsheet.BottomSheetDragHandleView(activity), LinearLayout.LayoutParams(MATCH_PARENT, dp(24)))
        title?.let(::title)
        behavior.skipCollapsed = true
        behavior.state = BottomSheetBehavior.STATE_EXPANDED
        // The page behind keeps the focus, and with it the keyboard and what is being typed.
        if (keepKeyboard) window?.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
        else @Suppress("DEPRECATION") window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        setOnShowListener { TapGuard.arm() }
        setOnDismissListener { TapGuard.arm(); onClosed() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        TapGuard.arm()
    }

    override fun dispatchTouchEvent(event: MotionEvent) = TapGuard.swallows(event) || super.dispatchTouchEvent(event)

    private fun dp(value: Int) = (value * activity.resources.displayMetrics.density).toInt()

    fun title(text: String) = add(TextView(activity).apply {
        this.text = text
        setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_TitleLarge)
        setTextColor(activity.getColor(R.color.on_surface))
        setPadding(dp(16), dp(4), dp(16), dp(8))
        ViewCompat.setAccessibilityHeading(this, true)
    })

    fun note(text: String) = add(TextView(activity).apply {
        this.text = text
        setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyLarge)
        setTextColor(activity.getColor(R.color.on_surface_variant))
        setPadding(dp(16), dp(2), dp(16), dp(8))
    })

    fun button(@StringRes text: Int, quiet: Boolean = false, action: (View) -> Unit) = add(
        MaterialButton(activity, null, if (quiet) androidx.appcompat.R.attr.borderlessButtonStyle else com.google.android.material.R.attr.materialButtonStyle).apply {
            setText(text)
            minHeight = dp(52)
            setOnClickListener(action)
        }, side = 16, top = if (quiet) 0 else 8)

    fun <T : View> add(view: T, side: Int = 0, top: Int = 0): T = view.also {
        content.addView(it, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { setMargins(dp(side), dp(top), dp(side), 0) })
    }

    /** Between groups of rows. */
    fun line() = add(View(activity).apply { setBackgroundColor(activity.getColor(R.color.outline)) }, side = 16).run {
        layoutParams = (layoutParams as LinearLayout.LayoutParams).apply { height = dp(1); setMargins(leftMargin, dp(6), rightMargin, dp(6)) }
    }

    /** A choice; [picked] marks it as one of several. Taking it closes the sheet. */
    fun row(title: String, body: String? = null, picked: Boolean? = null, @DrawableRes icon: Int = 0, action: () -> Unit) {
        val row = RowSettingBinding.inflate(layoutInflater, content, true)
        row.title.text = title
        row.body.text = body
        row.body.isVisible = body != null
        row.icon.isVisible = icon != 0
        if (icon != 0) row.icon.setImageResource(icon)
        if (picked != null) row.root.addView(MaterialRadioButton(activity).apply {
            isChecked = picked
            isClickable = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        row.root.isSelected = picked == true
        row.root.setOnClickListener { dismiss(); action() }
    }
}
