"""Outgoing email over SMTP (settings: SMTP_* and MAIL_FROM in .env). Without SMTP_HOST, messages are only logged."""
import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import make_msgid

from .config import get_settings

log = logging.getLogger("agric_cop.mail")


def configured() -> bool:
    return bool(get_settings().smtp_host)


def send(to: str, subject: str, body: str) -> None:
    """Raises on failure. Call through `deliver` from requests, so a mail problem never fails the request."""
    s = get_settings()
    if not s.smtp_host:
        if s.production:
            # Reset links in a log would let anyone who can read it take over accounts
            log.error("SMTP_HOST is not set: email to %s (%s) was not sent. See deploy/UBUNTU.md, step 8.", to, subject)
        else:
            log.warning("SMTP_HOST is not set; email to %s not sent.\nSubject: %s\n\n%s", to, subject, body)
        return
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s.mail_from, to, subject
    msg["Message-ID"] = make_msgid(domain=s.mail_from.rpartition("@")[2].rstrip(">") or None)
    msg.set_content(body)
    context = ssl.create_default_context()
    if s.smtp_security == "ssl":
        server: smtplib.SMTP = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=s.smtp_timeout, context=context)
    else:
        server = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=s.smtp_timeout)
    with server:
        if s.smtp_security == "starttls":
            server.starttls(context=context)
        if s.smtp_username:
            server.login(s.smtp_username, s.smtp_password or "")
        server.send_message(msg)


def deliver(to: str, subject: str, body: str) -> None:
    """For BackgroundTasks: runs after the response is sent, and only logs failures."""
    try:
        send(to, subject, body)
    except Exception:
        log.exception("Could not send email to %s (%s)", to, subject)
