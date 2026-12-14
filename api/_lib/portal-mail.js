const mail = require("./mail");

const baseUrl = () => (process.env.PORTAL_BASE_URL || process.env.PUBLIC_BASE_URL || "https://www.kin8ixtechnologies.com.ng").replace(/\/$/, "");

function configured() { return mail.configured(); }

async function sendUserMail({ to, subject, text }) {
  if (!mail.configured()) { const e = new Error("Mail not configured"); e.code = "MAIL_NOT_CONFIGURED"; throw e; }
  await mail.getTransporter().sendMail({
    from: `"KIN8IX" <${process.env.GMAIL_USER || process.env.MAIL_TO || "hello@kin8ixtechnologies.com.ng"}>`,
    to: mail.header(to),
    subject: mail.header(subject),
    text,
  });
}

async function sendVerifyEmail(user, token) {
  const link = `${baseUrl()}/portal/verify?token=${encodeURIComponent(token)}`;
  await sendUserMail({ to: user.email, subject: "Verify your KIN8IX portal email", text: `Hi ${user.full_name || "there"},\n\nVerify your email to access your KIN8IX client portal:\n${link}\n\nThis link expires in 24 hours.` });
  return link;
}

async function sendResetEmail(user, token) {
  const link = `${baseUrl()}/portal/reset-password?token=${encodeURIComponent(token)}`;
  await sendUserMail({ to: user.email, subject: "Reset your KIN8IX portal password", text: `Hi ${user.full_name || "there"},\n\nReset your KIN8IX portal password:\n${link}\n\nThis link expires in 1 hour.` });
  return link;
}

async function sendRequestAccessEmail(user, token, request) {
  const link = `${baseUrl()}/portal/verify?token=${encodeURIComponent(token)}&next=${encodeURIComponent("/portal/request?id=" + request.id)}`;
  await sendUserMail({ to: user.email, subject: `Your KIN8IX quote request ${request.reference_code} was received`, text: `Hi ${user.full_name || "there"},\n\nWe received your quote request (${request.reference_code}).\n\nUse this secure link to access your portal, set your password or sign in, and track your request:\n${link}\n\nThis link expires in 7 days.` });
  return link;
}

module.exports = { baseUrl, configured, sendUserMail, sendVerifyEmail, sendResetEmail, sendRequestAccessEmail };
