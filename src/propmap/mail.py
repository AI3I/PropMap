"""Sending password-reset links by email through an SMTP server you configure (PropMap has no mail
server of its own). Settings, in /etc/propmap.env:

  PROPMAP_PUBLIC_URL   the address people open, e.g. https://propmap.example.org (links point here)
  PROPMAP_SMTP_HOST    mail server, e.g. smtp.example.org
  PROPMAP_SMTP_PORT    587 (STARTTLS, default), 465 (TLS) or 25
  PROPMAP_SMTP_TLS     starttls (default), ssl or none
  PROPMAP_SMTP_USER    login, if the server wants one
  PROPMAP_SMTP_PASSWORD
  PROPMAP_SMTP_FROM    sender address, e.g. "PropMap <propmap@example.org>" (default: the login)
"""
import os
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import parseaddr


def _env(k, d=""):
    return os.environ.get(k, d).strip()


def public_url():
    return _env("PROPMAP_PUBLIC_URL").rstrip("/")


def enabled():
    """Reset by email works only with both a mail server and a fixed public address (links are never
    built from the request's Host header, which a client controls)."""
    return bool(_env("PROPMAP_SMTP_HOST") and public_url() and sender())


def sender():
    return _env("PROPMAP_SMTP_FROM") or _env("PROPMAP_SMTP_USER")


def send(to, subject, body):
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = sender(), to, subject
    msg.set_content(body, cte="7bit")   # plain ASCII: the link stays literal for every mail reader
    host, tls = _env("PROPMAP_SMTP_HOST"), _env("PROPMAP_SMTP_TLS", "starttls").lower()
    port = int(_env("PROPMAP_SMTP_PORT") or (465 if tls == "ssl" else 587 if tls == "starttls" else 25))
    ctx = ssl.create_default_context()
    smtp = smtplib.SMTP_SSL(host, port, context=ctx, timeout=20) if tls == "ssl" else smtplib.SMTP(host, port, timeout=20)
    with smtp:
        if tls == "starttls":
            smtp.starttls(context=ctx)
        if _env("PROPMAP_SMTP_USER"):
            smtp.login(_env("PROPMAP_SMTP_USER"), os.environ.get("PROPMAP_SMTP_PASSWORD", ""))
        smtp.send_message(msg, from_addr=parseaddr(sender())[1])


def send_reset(user, token):
    link = f"{public_url()}/?reset={token}"
    send(user["email"], "PropMap password reset", f"""Hello {user['username']},

Someone (hopefully you) asked to reset your PropMap password. To choose a new one, open:

{link}

The link works once, for one hour. If you didn't ask, ignore this message: your password stays as it is.

-- PropMap, {public_url()}
""")
