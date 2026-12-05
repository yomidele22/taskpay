// Sends emails through Brevo (free plan available).
// If BREVO_API_KEY isn't set yet, emails are printed in the terminal instead,
// so you can still click verification/reset links while testing.

async function sendEmail({ to, subject, html, text }) {
  const apiKey = process.env.BREVO_API_KEY;
  const from = process.env.EMAIL_FROM;          // a sender you verified in Brevo
  const fromName = process.env.EMAIL_FROM_NAME || 'TaskPay';

  if (!apiKey || !from) {
    if (process.env.NODE_ENV !== 'test') {
      console.log(`\n=== EMAIL (not sent: BREVO_API_KEY or EMAIL_FROM missing) ===\nTo: ${to}\nSubject: ${subject}\n${text}\n=============================================\n`);
    }
    return { sent: false };
  }

  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: from, name: fromName },
        to: [{ email: to }],
        subject, htmlContent: html, textContent: text,
      }),
    });
    if (!res.ok) {
      console.error('Brevo email failed:', res.status, await res.text());
      return { sent: false };
    }
    return { sent: true };
  } catch (err) {
    console.error('Brevo email error:', err.message);
    return { sent: false };
  }
}

// Email-safe layout: tables + inline styles, because Gmail/Outlook ignore most CSS.
function layout({ preheader, title, bodyHtml }) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f7f5">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${preheader}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7f5;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #dde5e0;font-family:Arial,Helvetica,sans-serif;color:#1c2b22">
  <tr><td style="background:#0b7a43;padding:18px 24px;font-size:22px;font-weight:bold;color:#ffffff;letter-spacing:-0.5px">TaskPay</td></tr>
  <tr><td style="padding:28px 24px 8px">
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#1c2b22">${title}</h1>
    ${bodyHtml}
  </td></tr>
  <tr><td style="padding:8px 24px 24px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff6e0;border-radius:10px">
      <tr><td style="padding:14px 16px;font-size:13px;line-height:1.5;color:#7a5200">
        <strong>Stay safe:</strong> TaskPay will never ask for your password, bank PIN or OTP,
        and never asks you to pay a fee to withdraw your earnings.
      </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:16px 24px;border-top:1px solid #dde5e0;font-size:12px;color:#8a978f;line-height:1.5">
    You received this email because of activity on your TaskPay account.<br>&copy; TaskPay, Nigeria
  </td></tr>
</table>
</td></tr></table></body></html>`;
}

const button = (link, label) => `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0">
  <tr><td style="background:#0b7a43;border-radius:10px">
    <a href="${link}" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none">${label}</a>
  </td></tr>
</table>
<p style="margin:0 0 4px;font-size:13px;color:#5b6b62">Button not working? Copy and paste this link into your browser:</p>
<p style="margin:0 0 16px;font-size:12px;word-break:break-all"><a href="${link}" style="color:#0b7a43">${link}</a></p>`;

const p = (text) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#33443a">${text}</p>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function verifyEmailMessage(link) {
  return {
    subject: 'Confirm your TaskPay email',
    html: layout({
      preheader: 'Confirm your email to finish setting up TaskPay.',
      title: 'Confirm your email',
      bodyHtml: p('Tap the button below to confirm your email address. The link works for 24 hours.') + button(link, 'Confirm email'),
    }),
    text: `Confirm your TaskPay email (link works for 24 hours):\n${link}`,
  };
}

function resetPasswordMessage(link, email = '') {
  return {
    subject: 'Reset your TaskPay password',
    html: layout({
      preheader: 'Use this link within 1 hour to choose a new password.',
      title: 'Reset your password',
      bodyHtml:
        p(`We received a request to reset the password for your TaskPay account${email ? ` (<strong>${esc(email)}</strong>)` : ''}.`) +
        p('Tap the button below to choose a new password. For your security, this link works <strong>once</strong> and expires in <strong>1 hour</strong>.') +
        button(link, 'Choose a new password') +
        p("Didn't ask for this? You can safely ignore this email. Your password won't change unless you use the link above."),
    }),
    text:
      `Reset your TaskPay password\n\n` +
      `We received a request to reset the password for your TaskPay account${email ? ` (${email})` : ''}.\n` +
      `Open this link within 1 hour to choose a new password (it works once):\n${link}\n\n` +
      `Didn't ask for this? Ignore this email. Your password won't change.\n` +
      `TaskPay will never ask for your password, bank PIN or OTP, or ask you to pay to withdraw.`,
  };
}

module.exports = { sendEmail, verifyEmailMessage, resetPasswordMessage };
