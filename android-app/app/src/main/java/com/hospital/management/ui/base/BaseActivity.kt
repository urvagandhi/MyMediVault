package com.hospital.management.ui.base

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.EditText
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.snackbar.Snackbar
import com.hospital.management.R
import com.hospital.management.data.api.AuthInterceptor
import com.hospital.management.data.api.RetrofitClient
import com.hospital.management.utils.NetworkMonitor
import com.hospital.management.utils.NetworkStatus
import com.hospital.management.utils.SessionManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Base activity that all activities should extend.
 * Sets up edge-to-edge display and status bar icon theming.
 * Automatically applies status bar top padding to avoid overlap.
 * Handles SESSION_REVOKED + AUTH_CODE_REQUIRED broadcasts.
 */
open class BaseActivity : AppCompatActivity() {

    /** Set to true in subclass onCreate (before super) to skip auto inset padding */
    protected var skipAutoInsets = false

    /** Override in auth screens (Login, Splash, etc.) to skip session revocation handling */
    open val isAuthScreen: Boolean = false

    private var sessionRevokedReceiver: BroadcastReceiver? = null
    private var authCodeRequiredReceiver: BroadcastReceiver? = null
    private var subscriptionExpiredReceiver: BroadcastReceiver? = null

    // Process-wide guard: we only want ONE reverify dialog visible at any
    // time, even if multiple concurrent 401s all fire the broadcast.
    companion object {
        @Volatile private var reverifyDialogShowing = false
        @Volatile private var subscriptionDialogShowing = false
        @Volatile private var dismissedBannerKey: String? = null
    }

    private var offlineSnackbar: Snackbar? = null
    private var subscriptionBannerView: LinearLayout? = null
    private var subscriptionBannerText: TextView? = null
    private var subscriptionBannerAction: TextView? = null
    private var subscriptionBannerClose: TextView? = null
    private var insetTargetView: View? = null
    private var cachedStatusBarTop: Int = 0
    private var networkObserverStarted = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Enable edge-to-edge
        WindowCompat.setDecorFitsSystemWindows(window, false)

        // Set status bar icon color based on theme
        val insetsController = WindowInsetsControllerCompat(window, window.decorView)
        val isDarkMode = (resources.configuration.uiMode and
                android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
                android.content.res.Configuration.UI_MODE_NIGHT_YES

        insetsController.isAppearanceLightStatusBars = !isDarkMode
        insetsController.isAppearanceLightNavigationBars = !isDarkMode

        // Register broadcast receivers for all non-auth screens
        if (!isAuthScreen) {
            sessionRevokedReceiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    runOnUiThread {
                        val reason = intent?.getStringExtra(AuthInterceptor.EXTRA_SESSION_REASON)
                        val message = when (reason) {
                            "SESSION_CONFLICT"  -> "You were logged out because you signed in on another device."
                            "ACCOUNT_DISABLED"  -> "Your account has been disabled by the administrator."
                            else                -> "Session expired. Please sign in again."
                        }
                        Toast.makeText(
                            this@BaseActivity,
                            message,
                            Toast.LENGTH_LONG
                        ).show()
                        lifecycleScope.launch {
                            SessionManager.logoutUser(this@BaseActivity)
                        }
                    }
                }
            }
            registerReceiver(
                sessionRevokedReceiver,
                IntentFilter(AuthInterceptor.ACTION_SESSION_REVOKED),
                Context.RECEIVER_NOT_EXPORTED
            )

            authCodeRequiredReceiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    runOnUiThread { showAuthCodeReverifyDialog() }
                }
            }
            registerReceiver(
                authCodeRequiredReceiver,
                IntentFilter(AuthInterceptor.ACTION_AUTH_CODE_REQUIRED),
                Context.RECEIVER_NOT_EXPORTED
            )

            subscriptionExpiredReceiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    val msg = intent?.getStringExtra(AuthInterceptor.EXTRA_SUBSCRIPTION_MESSAGE)
                    runOnUiThread { showSubscriptionExpiredDialog(msg) }
                }
            }
            registerReceiver(
                subscriptionExpiredReceiver,
                IntentFilter(AuthInterceptor.ACTION_SUBSCRIPTION_EXPIRED),
                Context.RECEIVER_NOT_EXPORTED
            )
        }
    }

    override fun onStart() {
        super.onStart()
        if (!networkObserverStarted) {
            networkObserverStarted = true
            observeNetworkStatus()
        }
    }

    private fun observeNetworkStatus() {
        lifecycleScope.launch {
            var isFirstEmission = true
            NetworkMonitor.status.collect { status ->
                val anchor = findViewById<View>(android.R.id.content) ?: return@collect
                when (status) {
                    NetworkStatus.OFFLINE -> {
                        if (offlineSnackbar == null || offlineSnackbar?.isShown == false) {
                            val message = offlineMessage()
                            offlineSnackbar = Snackbar.make(anchor, message, Snackbar.LENGTH_INDEFINITE)
                            offlineSnackbar?.show()
                        }
                    }
                    NetworkStatus.ONLINE -> {
                        offlineSnackbar?.dismiss()
                        offlineSnackbar = null
                        if (!isFirstEmission) {
                            Snackbar.make(anchor, "Back online", Snackbar.LENGTH_SHORT).show()
                        }
                    }
                    NetworkStatus.RECONNECTING -> { /* keep offline snackbar until confirmed */ }
                }
                isFirstEmission = false
            }
        }
    }

    /**
     * Subclasses override to indicate they're currently showing cached data.
     * When true, the offline snackbar says "Viewing saved data — you are offline"
     * instead of the plain "You are offline".
     */
    protected open fun isShowingCachedData(): Boolean = false

    private fun offlineMessage(): String =
        if (isShowingCachedData()) "Viewing saved data — you are offline"
        else "You are offline"

    override fun onDestroy() {
        super.onDestroy()
        sessionRevokedReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Exception) {}
        }
        authCodeRequiredReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Exception) {}
        }
        subscriptionExpiredReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Exception) {}
        }
    }

    override fun onResume() {
        super.onResume()
        if (!isAuthScreen) {
            refreshSubscriptionBanner()
            syncSubscriptionStateFromServer()
        }
    }

    private fun syncSubscriptionStateFromServer() {
        lifecycleScope.launch {
            try {
                val tm = com.hospital.management.data.local.TokenManager(this@BaseActivity)
                if (!withContext(Dispatchers.IO) { tm.hasValidToken() }) return@launch
                val api = RetrofitClient.getApiService(this@BaseActivity)
                val res = withContext(Dispatchers.IO) { api.getCurrentHospital() }
                val hospital = res.body()?.data ?: return@launch
                if (res.isSuccessful) {
                    withContext(Dispatchers.IO) {
                        tm.saveSubscriptionState(
                            hospital.isReadOnlySubscription,
                            hospital.subscriptionStatus,
                            hospital.subscriptionExpiresAt,
                            hospital.subscriptionType,
                            hospital.daysRemaining
                        )
                    }
                    refreshSubscriptionBanner()
                }
            } catch (_: Exception) {
                // Keep cached subscription state when offline/unreachable
            }
        }
    }

    protected fun refreshSubscriptionBanner() {
        lifecycleScope.launch {
            val tm = com.hospital.management.data.local.TokenManager(this@BaseActivity)
            val isExpired = withContext(Dispatchers.IO) { tm.isSubscriptionExpired() }
            val status = withContext(Dispatchers.IO) { tm.getSubscriptionStatus() }
            val subType = withContext(Dispatchers.IO) { tm.getSubscriptionType() }
            val daysRemaining = withContext(Dispatchers.IO) { tm.getSubscriptionDaysRemaining() }
            val bannerKey = "$status:${subType ?: ""}:${daysRemaining ?: ""}"
            val banner = subscriptionBannerView ?: return@launch
            val isDarkMode = (resources.configuration.uiMode and
                    Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

            when {
                isExpired || status == "expired" -> {
                    val bgColor = if (isDarkMode) Color.parseColor("#991B1B") else Color.parseColor("#DC2626")
                    banner.setBackgroundColor(bgColor)
                    subscriptionBannerText?.text = "Subscription expired — Read-only mode (uploads & downloads paused)"
                    subscriptionBannerText?.setTextColor(Color.WHITE)
                    subscriptionBannerAction?.visibility = View.VISIBLE
                    subscriptionBannerAction?.setOnClickListener { showSubscriptionExpiredDialog() }
                    subscriptionBannerClose?.visibility = View.GONE
                    banner.setOnClickListener { showSubscriptionExpiredDialog() }
                    setSubscriptionBannerVisible(true, isDarkMode)
                }
                status == "grace_period" && dismissedBannerKey != bannerKey -> {
                    val bgColor = if (isDarkMode) Color.parseColor("#854D0E") else Color.parseColor("#CA8A04")
                    banner.setBackgroundColor(bgColor)
                    subscriptionBannerText?.text = "Subscription in grace period — please renew before access is restricted"
                    subscriptionBannerText?.setTextColor(Color.WHITE)
                    subscriptionBannerAction?.visibility = View.VISIBLE
                    val graceTitle = "Subscription in Grace Period"
                    val graceMsg = "Your hospital subscription has expired and is currently in a grace period. All features remain temporarily available.\n\nPlease contact your account representative or email urvagandhi24@gmail.com to renew before read-only mode takes effect."
                    subscriptionBannerAction?.setOnClickListener { showSubscriptionExpiredDialog(graceMsg, graceTitle) }
                    subscriptionBannerClose?.visibility = View.VISIBLE
                    subscriptionBannerClose?.setOnClickListener {
                        dismissedBannerKey = bannerKey
                        setSubscriptionBannerVisible(false, isDarkMode)
                    }
                    banner.setOnClickListener { showSubscriptionExpiredDialog(graceMsg, graceTitle) }
                    setSubscriptionBannerVisible(true, isDarkMode)
                }
                (status == "trialing" || (daysRemaining != null && daysRemaining in 0..7)) && dismissedBannerKey != bannerKey -> {
                    val bgColor = if (isDarkMode) Color.parseColor("#854D0E") else Color.parseColor("#CA8A04")
                    banner.setBackgroundColor(bgColor)
                    val planLabel = if (subType == "trial") "trial" else "subscription"
                    val daysText = when {
                        daysRemaining == null -> "Your $planLabel is active"
                        daysRemaining <= 0 -> "Your $planLabel expires today"
                        daysRemaining == 1 -> "Your $planLabel expires in 1 day"
                        else -> "Your $planLabel expires in $daysRemaining days"
                    }
                    subscriptionBannerText?.text = "$daysText — renew to avoid interruption"
                    subscriptionBannerText?.setTextColor(Color.WHITE)
                    subscriptionBannerAction?.visibility = View.VISIBLE
                    val trialTitle = if (subType == "trial") "Trial Period" else "Subscription Expiring Soon"
                    val trialMsg = "$daysText. All clinical features remain active during this period.\n\nTo ensure uninterrupted access, please contact your account representative or email urvagandhi24@gmail.com to renew."
                    subscriptionBannerAction?.setOnClickListener { showSubscriptionExpiredDialog(trialMsg, trialTitle) }
                    subscriptionBannerClose?.visibility = View.VISIBLE
                    subscriptionBannerClose?.setOnClickListener {
                        dismissedBannerKey = bannerKey
                        setSubscriptionBannerVisible(false, isDarkMode)
                    }
                    banner.setOnClickListener { showSubscriptionExpiredDialog(trialMsg, trialTitle) }
                    setSubscriptionBannerVisible(true, isDarkMode)
                }
                else -> {
                    setSubscriptionBannerVisible(false, isDarkMode)
                }
            }
        }
    }

    private fun setSubscriptionBannerVisible(visible: Boolean, isDarkMode: Boolean) {
        val banner = subscriptionBannerView ?: return
        banner.visibility = if (visible) View.VISIBLE else View.GONE
        if (visible) {
            banner.updatePadding(top = cachedStatusBarTop + dp(10))
            insetTargetView?.updatePadding(top = 0)
            WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars = false
        } else {
            insetTargetView?.updatePadding(top = cachedStatusBarTop)
            WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars = !isDarkMode
        }
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()

    protected fun showSubscriptionExpiredDialog(
        customMessage: String? = null,
        customTitle: String? = null
    ) {
        if (subscriptionDialogShowing) return
        if (isFinishing || isDestroyed) return
        subscriptionDialogShowing = true

        val title = customTitle?.takeIf { it.isNotBlank() } ?: "Subscription Expired"
        val message = customMessage?.takeIf { it.isNotBlank() }
            ?: "Your hospital subscription has expired. Existing patient records remain viewable in read-only mode, while adding patients, uploading files, and downloading exports are disabled until renewal.\n\nTo renew your access, please contact your account representative or email urvagandhi24@gmail.com."

        MaterialAlertDialogBuilder(this)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton("Got it") { d, _ -> d.dismiss() }
            .setOnDismissListener { subscriptionDialogShowing = false }
            .show()
    }

    /**
     * Blocking dialog that asks the user for the 6-digit Auth Code so we can
     * bump the session's 7-day freshness window without forcing a full
     * re-login. Called when the server returns 401 code=AUTH_CODE_REQUIRED.
     */
    private fun showAuthCodeReverifyDialog() {
        if (reverifyDialogShowing) return
        if (isFinishing || isDestroyed) return
        reverifyDialogShowing = true

        val padding = (resources.displayMetrics.density * 16).toInt()
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER
            hint = "6-digit Auth Code"
            filters = arrayOf(InputFilter.LengthFilter(6))
            setPadding(padding, padding, padding, padding)
        }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, 0, padding, 0)
            addView(
                input,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            )
        }

        val dialog = MaterialAlertDialogBuilder(this, R.style.AlertDialogTheme)
            .setTitle("Re-verify your Auth Code")
            .setMessage(
                "For your security, please re-enter your hospital's 6-digit " +
                "Auth Code. You'll stay signed in for another 7 days."
            )
            .setView(container)
            .setCancelable(false)
            .setPositiveButton("Verify", null) // overridden below so Verify doesn't auto-dismiss
            .setNegativeButton("Sign Out") { _, _ ->
                reverifyDialogShowing = false
                lifecycleScope.launch {
                    SessionManager.logoutUser(this@BaseActivity)
                }
            }
            .create()

        dialog.setOnShowListener {
            val btn = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            btn.setOnClickListener {
                val code = input.text?.toString()?.trim().orEmpty()
                if (!code.matches(Regex("^\\d{6}$"))) {
                    input.error = "Enter a 6-digit code"
                    return@setOnClickListener
                }
                btn.isEnabled = false
                input.isEnabled = false
                performReverify(code) { success, message ->
                    runOnUiThread {
                        if (success) {
                            reverifyDialogShowing = false
                            dialog.dismiss()
                            Toast.makeText(
                                this@BaseActivity,
                                "Verified. You're good for another 7 days.",
                                Toast.LENGTH_SHORT
                            ).show()
                        } else {
                            btn.isEnabled = true
                            input.isEnabled = true
                            input.text?.clear()
                            input.error = message ?: "Invalid code"
                        }
                    }
                }
            }
        }

        // Soft keyboard up automatically
        dialog.window?.let { window ->
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)
            
            // Premium background blur for Android 12+ (API 31+)
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
                window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
                window.setBackgroundBlurRadius(30)
            }
            
            // Deep dim for extra focus
            window.setDimAmount(0.6f)
        }
        
        dialog.show()
    }

    private fun performReverify(code: String, done: (Boolean, String?) -> Unit) {
        lifecycleScope.launch {
            try {
                val api = RetrofitClient.getApiService(this@BaseActivity)
                val res = withContext(Dispatchers.IO) {
                    api.reverifyAuthCode(mapOf("authCode" to code))
                }
                if (res.isSuccessful && res.body()?.get("success") == true) {
                    done(true, null)
                } else {
                    val msg = (res.body()?.get("message") as? String)
                        ?: "Invalid Auth Code. Please try again."
                    done(false, msg)
                }
            } catch (e: Exception) {
                done(false, "Network error: ${e.message}")
            }
        }
    }

    override fun setContentView(layoutResID: Int) {
        super.setContentView(layoutResID)
        attachSubscriptionBannerHost()
        applyAutoInsets()
    }

    override fun setContentView(view: View?) {
        super.setContentView(view)
        attachSubscriptionBannerHost()
        applyAutoInsets()
    }

    override fun setContentView(view: View?, params: ViewGroup.LayoutParams?) {
        super.setContentView(view, params)
        attachSubscriptionBannerHost()
        applyAutoInsets()
    }

    private fun attachSubscriptionBannerHost() {
        if (isAuthScreen || subscriptionBannerView != null) return
        val contentParent = findViewById<ViewGroup>(android.R.id.content) ?: return
        if (contentParent.childCount == 0) return

        val activityRoot = contentParent.getChildAt(0)
        contentParent.removeViewAt(0)

        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val banner = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            setPadding(dp(16), dp(10), dp(12), dp(10))
            elevation = dp(4).toFloat()
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val textView = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f
            ).apply {
                marginEnd = dp(8)
            }
        }

        val actionBg = GradientDrawable().apply {
            setColor(Color.argb(48, 255, 255, 255))
            cornerRadius = dp(6).toFloat()
        }
        val actionBtn = TextView(this).apply {
            text = "Details"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            background = actionBg
            setPadding(dp(10), dp(5), dp(10), dp(5))
            isClickable = true
            isFocusable = true
        }

        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(4), dp(6), dp(4))
            visibility = View.GONE
            contentDescription = "Dismiss banner"
            isClickable = true
            isFocusable = true
        }

        banner.addView(textView)
        banner.addView(actionBtn)
        banner.addView(closeBtn)

        wrapper.addView(banner)
        wrapper.addView(
            activityRoot,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        )
        contentParent.addView(wrapper)

        subscriptionBannerView = banner
        subscriptionBannerText = textView
        subscriptionBannerAction = actionBtn
        subscriptionBannerClose = closeBtn
    }

    private fun applyAutoInsets() {
        if (skipAutoInsets) return

        val topSection = findViewById<View>(com.hospital.management.R.id.layoutTopSection)
        if (topSection != null) {
            applyStatusBarInsets(topSection)
        } else {
            val contentParent = findViewById<ViewGroup>(android.R.id.content)
            val wrapper = contentParent?.getChildAt(0) as? ViewGroup
            val target = if (wrapper != null && subscriptionBannerView != null && wrapper.childCount > 1) {
                wrapper.getChildAt(1)
            } else {
                contentParent
            }
            if (target != null) {
                applyStatusBarInsets(target)
            }
        }
    }

    /**
     * Apply top padding for status bar insets to the given view.
     */
    protected fun applyStatusBarInsets(view: View) {
        insetTargetView = view
        ViewCompat.setOnApplyWindowInsetsListener(view) { v, windowInsets ->
            val insets = windowInsets.getInsets(WindowInsetsCompat.Type.statusBars())
            cachedStatusBarTop = insets.top
            val isBannerVisible = subscriptionBannerView?.visibility == View.VISIBLE
            v.updatePadding(top = if (isBannerVisible) 0 else insets.top)
            if (isBannerVisible) {
                subscriptionBannerView?.updatePadding(top = insets.top + dp(10))
            }
            windowInsets
        }
    }
}
