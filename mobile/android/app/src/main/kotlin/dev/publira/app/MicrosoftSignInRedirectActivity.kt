package dev.publira.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Where Microsoft's sign-in page returns to, handing the answer to the sign-in
 * waiting for it.
 *
 * A browser opens this in a task of its own. AppAuth's own receiver passes the
 * answer on from there and relies on the task affinity to reach the task the
 * sign-in started in, which [MainActivity]'s empty affinity rules out: the
 * answer would open a second, stateless [AUTHORIZATION_ACTIVITY] and be lost.
 * Starting it from [MainActivity] stays in that task, where clearing the top
 * closes the browser tab and reaches the activity that is waiting.
 */
class MicrosoftSignInRedirectActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val main = MainActivity.current
        if (main == null) {
            // The sign-in went with the process that started it, so all that
            // is left is to take the reader back to the app.
            packageManager.getLaunchIntentForPackage(packageName)?.let {
                startActivity(it.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
            }
        } else {
            main.startActivity(
                Intent()
                    .setClassName(this, AUTHORIZATION_ACTIVITY)
                    .setData(intent.data)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
        }
        finish()
    }

    private companion object {
        const val AUTHORIZATION_ACTIVITY = "net.openid.appauth.AuthorizationManagementActivity"
    }
}
