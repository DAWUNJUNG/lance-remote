package com.dawunjung.tailremote.android

import android.annotation.SuppressLint
import android.os.Build
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.core.view.ViewCompat
import androidx.core.view.children
import androidx.recyclerview.widget.ItemTouchHelper
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.dawunjung.tailremote.android.databinding.SheetShortcutBinding
import com.google.android.material.chip.ChipGroup

/** The keys that did not fit on the row, and the place to change the row. */
class KeySheet(private val activity: MainActivity, private val row: KeyRow, private val padChanged: () -> Unit) {
    /** Without the focus it cannot see Back; the activity closes it. */
    var shown: Sheet? = null
        private set

    private val platform get() = row.platform

    fun show() {
        val sheet = Sheet(activity, activity.getString(R.string.more_keys), keepKeyboard = true)
        val rest = (Settings.shortcuts + RowKeys.BUILT_IN).filter { it !in Settings.keyRow }
        val height = activity.window.decorView.dp(48)
        fun group() = sheet.add(ChipGroup(activity).apply { chipSpacingHorizontal = dp(6); chipSpacingVertical = 0 }, side = 16, top = 4)
        val combos = group()
        activity.current?.combos { all ->
            for ((id, name) in all) combos.addView(activity.keyCap(name).apply {
                slim(4)
                setOnClickListener { activity.current?.combo(id) }
            }, ViewGroup.LayoutParams(WRAP_CONTENT, height))
        }
        val keys = group()
        for (key in rest) keys.addView(cap(key).apply {
            slim(4)
            if (RowKeys.repeats(key)) repeatWhileHeld { row.press(key) }
            else {
                setOnClickListener { row.press(key) }
                if (key in Settings.shortcuts) setOnLongClickListener { sheet.dismiss(); forget(key); true }
            }
        }, ViewGroup.LayoutParams(WRAP_CONTENT, height))
        sheet.row(activity.getString(R.string.make_shortcut), activity.getString(R.string.make_shortcut_body)) { make() }
        sheet.row(activity.getString(R.string.arrange_keys), activity.getString(R.string.arrange_keys_body)) { arrange() }
        sheet.row(activity.getString(if (Settings.padShown) R.string.hide_pad else R.string.show_pad), activity.getString(R.string.pad_body)) {
            Settings.padShown = !Settings.padShown
            padChanged()
        }
        sheet.row(activity.getString(if (Settings.typedText) R.string.hide_typed else R.string.show_typed), activity.getString(R.string.typed_body)) {
            Settings.typedText = !Settings.typedText
            activity.settingsChanged()
        }
        shown = sheet
        // Back goes to the phone's keyboard first, which this sheet covers.
        val back = if (Build.VERSION.SDK_INT >= 33) OnBackInvokedCallback { sheet.dismiss() }.also {
            activity.onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_OVERLAY, it)
        } else null
        sheet.onClosed = {
            shown = null
            if (Build.VERSION.SDK_INT >= 33 && back != null) activity.onBackInvokedDispatcher.unregisterOnBackInvokedCallback(back)
        }
        sheet.show()
    }

    private fun cap(key: String) = activity.keyCap(activity.keyLabel(key, platform))

    private fun forget(key: String) {
        val sheet = Sheet(activity, activity.keyLabel(key, platform))
        sheet.row(activity.getString(R.string.delete_shortcut)) { Settings.shortcuts -= key }
        sheet.show()
    }

    private fun make() {
        val sheet = Sheet(activity, activity.getString(R.string.make_shortcut))
        val views = SheetShortcutBinding.inflate(activity.layoutInflater, sheet.content, true)
        val held = LinkedHashSet<String>()
        fun key() = views.key.text?.lastOrNull()?.let(RowKeys::codeOf)
        fun render() {
            val code = key()
            views.save.isEnabled = held.isNotEmpty() && code != null
            views.save.text = if (views.save.isEnabled) activity.getString(R.string.add_key, activity.keyLabel(RowKeys.shortcut(held, code!!, platform), platform)) else activity.getString(R.string.add)
        }
        for (code in RowKeys.modifiers(platform)) views.modifiers.addView(cap(code).apply {
            setOnClickListener {
                isSelected = !isSelected
                if (isSelected) held += code else held -= code
                Buzz.PICK.on(this)
                render()
            }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, activity.window.decorView.dp(48)).apply { marginEnd = activity.window.decorView.dp(8) })
        views.key.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(text: android.text.Editable?) = render()
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit
        })
        views.save.setOnClickListener {
            val made = RowKeys.shortcut(held, key()!!, platform)
            Settings.shortcuts = (Settings.shortcuts + made).distinct()
            Settings.keyRow = (Settings.keyRow + made).distinct()
            row.build()
            Buzz.DONE.on(it)
            sheet.dismiss()
        }
        render()
        sheet.show()
    }

    /** What is above the line is on the row, in that order. */
    private fun arrange() {
        val sheet = Sheet(activity, activity.getString(R.string.arrange_keys))
        sheet.note(activity.getString(R.string.arrange_hint))
        val line = ""
        val items = ArrayList(Settings.keyRow + line + (Settings.shortcuts + RowKeys.BUILT_IN).filter { it !in Settings.keyRow })
        val list = RecyclerView(activity).apply { layoutManager = LinearLayoutManager(activity) }
        fun save() {
            Settings.keyRow = items.takeWhile { it != line }
            row.build()
        }
        fun move(from: Int, to: Int) {
            if (from !in items.indices || to !in items.indices) return
            items.add(to, items.removeAt(from))
            list.adapter!!.notifyItemMoved(from, to)
        }
        val drag = ItemTouchHelper(object : ItemTouchHelper.SimpleCallback(ItemTouchHelper.UP or ItemTouchHelper.DOWN, 0) {
            override fun isLongPressDragEnabled() = false
            override fun onMove(view: RecyclerView, from: RecyclerView.ViewHolder, to: RecyclerView.ViewHolder): Boolean {
                move(from.bindingAdapterPosition, to.bindingAdapterPosition)
                Buzz.PICK.on(view)
                return true
            }
            override fun onSwiped(holder: RecyclerView.ViewHolder, direction: Int) = Unit
            override fun clearView(view: RecyclerView, holder: RecyclerView.ViewHolder) {
                super.clearView(view, holder)
                Buzz.DROP.on(view)
                save()
            }
        })
        list.adapter = object : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
            override fun getItemCount() = items.size
            override fun getItemViewType(position: Int) = if (items[position] == line) 1 else 0

            @SuppressLint("ClickableViewAccessibility") // Screen readers get "move up" and "move down" instead.
            override fun onCreateViewHolder(parent: ViewGroup, type: Int): RecyclerView.ViewHolder {
                val name = TextView(activity).apply {
                    setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyLarge)
                    setTextColor(activity.getColor(if (type == 1) R.color.primary else R.color.on_surface))
                }
                val view = LinearLayout(activity).apply {
                    gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(52)
                    setPadding(dp(16), 0, dp(4), 0)
                    layoutParams = RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
                    fun line() = View(activity).apply { setBackgroundColor(activity.getColor(R.color.primary)) }
                    if (type == 0) addView(name, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f)) else {
                        name.setPadding(dp(12), 0, dp(12), 0)
                        setPadding(dp(16), 0, dp(16), 0)
                        addView(line(), LinearLayout.LayoutParams(0, dp(1), 1f))
                        addView(name)
                        addView(line(), LinearLayout.LayoutParams(0, dp(1), 1f))
                    }
                }
                val holder = object : RecyclerView.ViewHolder(view) {}
                if (type == 0) {
                    view.addView(ImageButton(activity, null, 0, R.style.StageButton).apply {
                        setImageResource(R.drawable.ic_drag)
                        imageTintList = activity.getColorStateList(R.color.on_surface_variant)
                        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                        setOnTouchListener { _, event -> if (event.actionMasked == MotionEvent.ACTION_DOWN) drag.startDrag(holder); false }
                    }, LinearLayout.LayoutParams(view.dp(48), view.dp(48)))
                    for ((text, step) in listOf(R.string.move_up to -1, R.string.move_down to 1)) ViewCompat.addAccessibilityAction(view, activity.getString(text)) { _, _ ->
                        move(holder.bindingAdapterPosition, holder.bindingAdapterPosition + step)
                        save()
                        true
                    }
                }
                return holder
            }

            override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
                val key = items[position]
                val name = (holder.itemView as ViewGroup).children.first { it is TextView } as TextView
                name.text = if (key == line) activity.getString(R.string.arrange_line) else activity.keyLabel(key, platform)
            }
        }
        drag.attachToRecyclerView(list)
        sheet.content.addView(list, LinearLayout.LayoutParams(MATCH_PARENT, (activity.resources.displayMetrics.heightPixels * 0.55).toInt()))
        sheet.button(R.string.restore_keys, quiet = true) {
            Settings.keyRow = RowKeys.DEFAULT
            row.build()
            sheet.dismiss()
        }
        sheet.show()
    }
}
