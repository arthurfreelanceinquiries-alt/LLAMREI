package app.llamrei.widgets

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Fires exact alarms via high-priority Notification + setFullScreenIntent, re-arms on boot with
 * background sync + remote ack, and exposes diagnostic permission checks in ServerConfigActivity.
 */
class ExactAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            val pendingResult = goAsync()
            thread {
                try {
                    LlamreiWidgetSync.getCachedSnapshot(context)?.let {
                        LlamreiWidgetSync.scheduleExactAlarmsFromSnapshot(context, it)
                    }
                    val snap = LlamreiWidgetSync.syncWithServer(context)
                    refreshAllWidgetProviders(context, snap)
                    LlamreiWidgetSync.sendRemoteAcknowledgement(
                        context,
                        "boot_rearm",
                        "",
                        if (snap != null) "verified" else "offline",
                        "BOOT_COMPLETED exact alarm recovery",
                    )
                } finally {
                    pendingResult.finish()
                }
            }
            return
        }
        val alarmId = intent.getStringExtra("alarm_id") ?: return
        val title = intent.getStringExtra("alarm_title") ?: "Llamrei Hard Alarm"
        val channelId = "llamrei_hard_alarms"
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(channelId, "Llamrei Hard Alarms", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(null, null)
                enableVibration(true)
            }
            nm.createNotificationChannel(ch)
        }

        val ringIntent = Intent(context, AlarmRingingActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("alarm_id", alarmId)
            putExtra("alarm_title", title)
        }
        val fullScreenPi = PendingIntent.getActivity(
            context,
            alarmId.hashCode(),
            ringIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.Notification.Builder(context, channelId)
        } else {
            @Suppress("DEPRECATION")
            android.app.Notification.Builder(context)
        }
        val notif = builder
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("HARD ALARM LLAMREI")
            .setContentText(title)
            .setCategory(android.app.Notification.CATEGORY_ALARM)
            .setFullScreenIntent(fullScreenPi, true)
            .setAutoCancel(true)
            .build()

        nm.notify(alarmId.hashCode(), notif)

        val pendingResult = goAsync()
        thread {
            try {
                LlamreiWidgetSync.sendRemoteAcknowledgement(context, "alarm_ring", alarmId, "verified", title)
            } finally {
                pendingResult.finish()
            }
        }
    }
}

class AlarmRingingActivity : Activity() {
    private var mediaPlayer: MediaPlayer? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val alarmId = intent.getStringExtra("alarm_id") ?: ""
        val title = intent.getStringExtra("alarm_title") ?: "Llamrei Hard Alarm"

        val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        runCatching {
            mediaPlayer = MediaPlayer().apply {
                setDataSource(this@AlarmRingingActivity, uri)
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                isLooping = true
                prepare()
                start()
            }
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 96, 48, 96)
            setBackgroundColor(0xFF09090B.toInt())
        }
        val tv = TextView(this).apply {
            text = title
            textSize = 22f
            setTextColor(0xFFA4ACFF.toInt())
        }
        val btnSnooze = Button(this).apply {
            text = "Snooze 10 Menit"
            setOnClickListener {
                mediaPlayer?.stop()
                thread {
                    LlamreiWidgetSync.enqueueOfflineMutation(this@AlarmRingingActivity, "alarm_snooze", alarmId, JSONObject().put("minutes", 10))
                    val snap = LlamreiWidgetSync.syncWithServer(this@AlarmRingingActivity)
                    LlamreiWidgetSync.sendRemoteAcknowledgement(this@AlarmRingingActivity, "alarm_snooze", alarmId, if (snap != null) "verified" else "pending", "Snooze 10m")
                    refreshAllWidgetProviders(this@AlarmRingingActivity, snap)
                }
                finish()
            }
        }
        val btnDismiss = Button(this).apply {
            text = "Dismiss Alarm"
            setOnClickListener {
                mediaPlayer?.stop()
                thread {
                    LlamreiWidgetSync.enqueueOfflineMutation(this@AlarmRingingActivity, "alarm_dismiss", alarmId)
                    val snap = LlamreiWidgetSync.syncWithServer(this@AlarmRingingActivity)
                    LlamreiWidgetSync.sendRemoteAcknowledgement(this@AlarmRingingActivity, "alarm_dismiss", alarmId, if (snap != null) "verified" else "pending", "Dismissed on device")
                    refreshAllWidgetProviders(this@AlarmRingingActivity, snap)
                }
                finish()
            }
        }
        root.addView(tv)
        root.addView(btnSnooze)
        root.addView(btnDismiss)
        setContentView(root)
    }

    override fun onDestroy() {
        mediaPlayer?.release()
        mediaPlayer = null
        super.onDestroy()
    }
}

class ServerConfigActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val (lan, ts, tok) = LlamreiWidgetSync.getEndpoints(this)
        val (deviceId, deviceToken) = LlamreiWidgetSync.getDeviceIdentity(this)
        val diag = LlamreiWidgetSync.getDiagnostics(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 64, 48, 64)
            setBackgroundColor(0xFF09090B.toInt())
        }
        val title = TextView(this).apply {
            text = "Llamrei Companion Config & Diagnostics"
            setTextColor(0xFFA4ACFF.toInt())
            textSize = 16f
        }
        val diagTv = TextView(this).apply {
            text = "Exact Alarm: ${if (diag.exactAlarmAllowed) "DIIZINKAN" else "DIBLOKIR (buka izin)"} · Outbox: ${diag.outboxCount} · Status: ${if (diag.deviceRevoked) "DICABUT" else "Aktif"}"
            setTextColor(if (diag.deviceRevoked || !diag.exactAlarmAllowed) 0xFFF87171.toInt() else 0xFF34D399.toInt())
            textSize = 12f
        }
        val etLan = EditText(this).apply {
            hint = "LAN URL (mis. http://192.168.1.x:4321)"
            setText(lan)
            setTextColor(0xFFF4F4F5.toInt())
        }
        val etTs = EditText(this).apply {
            hint = "Tailscale Serve HTTPS (mis. https://host.tailnet.ts.net)"
            setText(ts)
            setTextColor(0xFFF4F4F5.toInt())
        }
        val etTok = EditText(this).apply {
            hint = "API Bearer Token (.api.token)"
            setText(tok)
            setTextColor(0xFFF4F4F5.toInt())
        }
        val etDevId = EditText(this).apply {
            hint = "Trusted Device ID (dari Llamrei Pair)"
            setText(deviceId)
            setTextColor(0xFFF4F4F5.toInt())
        }
        val etDevTok = EditText(this).apply {
            hint = "Device Pairing Token (ltok_...)"
            setText(deviceToken)
            setTextColor(0xFFF4F4F5.toInt())
        }
        val statusTv = TextView(this).apply {
            text = if (diag.lastError.isNotBlank()) "Catatan terakhir: ${diag.lastError}" else ""
            setTextColor(0xFFA1A1AA.toInt())
        }
        val btnSave = Button(this).apply {
            text = "Simpan & Sync Widget Sekarang"
            setOnClickListener {
                LlamreiWidgetSync.configureEndpoints(
                    this@ServerConfigActivity,
                    etLan.text.toString(),
                    etTs.text.toString(),
                    etTok.text.toString(),
                    etDevId.text.toString(),
                    etDevTok.text.toString(),
                )
                thread {
                    val snap = LlamreiWidgetSync.syncWithServer(this@ServerConfigActivity)
                    val nextDiag = LlamreiWidgetSync.getDiagnostics(this@ServerConfigActivity)
                    refreshAllWidgetProviders(this@ServerConfigActivity, snap)
                    runOnUiThread {
                        statusTv.text = when {
                            nextDiag.deviceRevoked -> "DITOLAK: Akses perangkat telah dicabut oleh server."
                            snap != null -> "Tersambung & Widget Disinkronkan (${nextDiag.lastSyncAt})"
                            else -> "Tersimpan (Mode Offline Cache: ${nextDiag.lastError})"
                        }
                    }
                }
            }
        }
        val btnOpenWeb = Button(this).apply {
            text = "Buka Dashboard Penuh (Web)"
            setBackgroundColor(0xFFA4ACFF.toInt())
            setTextColor(0xFF111318.toInt())
            setOnClickListener {
                startActivity(Intent(this@ServerConfigActivity, MainActivity::class.java))
                finish()
            }
        }
        root.addView(title)
        root.addView(diagTv)
        root.addView(btnOpenWeb)
        root.addView(etLan)
        root.addView(etTs)
        root.addView(etTok)
        root.addView(etDevId)
        root.addView(etDevTok)
        root.addView(btnSave)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !diag.exactAlarmAllowed) {
            val btnPerm = Button(this).apply {
                text = "Izinkan Exact Alarm di Android Settings"
                setOnClickListener {
                    startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
                }
            }
            root.addView(btnPerm)
        }
        root.addView(statusTv)
        setContentView(root)
    }
}
