"""Forgotten passwords: the emailed link, its limits, and the SMTP sender."""
import re
import smtplib
from datetime import timedelta

import pytest
from sqlalchemy import update
from sqlalchemy.orm import Session

from app import mail
from app.config import get_settings
from app.db import get_engine
from app.models import PasswordReset
from app.seed import load

NEW = "Fresh-Passw0rd!"


@pytest.fixture
def outbox(monkeypatch):
    sent: list[dict] = []
    monkeypatch.setattr(mail, "send", lambda to, subject, body: sent.append({"to": to, "subject": subject, "body": body}))
    return sent


def account(who: str) -> tuple[str, str]:
    u = next(u for u in load("users.json") if u["email"].startswith(f"{who}@"))
    return u["email"], u["password"]


def token_from(message: dict) -> str:
    return re.search(r"/reset-password#(\S+)", message["body"]).group(1)


def ask(c, email: str):
    return c.post("/api/auth/password-reset", json={"email": email})


def test_reset_flow(client, outbox):
    email, old = account("viewer")
    signed_in = client("viewer")
    c = client()
    r = ask(c, email.upper())
    assert r.status_code == 202
    assert len(outbox) == 1 and outbox[0]["to"] == email
    assert outbox[0]["body"].count(get_settings().public_url) == 1
    token = token_from(outbox[0])

    assert c.post("/api/auth/password-reset/check", json={"token": token}).status_code == 204
    weak = c.post("/api/auth/password-reset/confirm", json={"token": token, "password": "short"})
    assert weak.status_code == 400  # a weak password doesn't spend the link
    assert c.post("/api/auth/password-reset/confirm", json={"token": token, "password": NEW}).status_code == 204
    assert outbox[-1]["subject"] == "Your Agric CoP password was changed"

    assert c.post("/api/auth/login", json={"email": email, "password": old}).status_code == 401
    assert c.post("/api/auth/login", json={"email": email, "password": NEW}).status_code == 200
    assert signed_in.get("/api/auth/me").json() is None  # every old session ended
    again = c.post("/api/auth/password-reset/confirm", json={"token": token, "password": "An0ther-Passw0rd!"})
    assert again.status_code == 400 and "invalid or has expired" in again.json()["detail"]


def test_unknown_address_gets_the_same_answer(client, outbox):
    known = ask(client(), account("viewer")[0])
    unknown = ask(client(), "nobody@example.org")
    assert unknown.status_code == known.status_code == 202
    assert unknown.json() == known.json()
    assert len(outbox) == 1


def test_only_the_latest_link_works(client, outbox):
    c, email = client(), account("viewer")[0]
    ask(c, email)
    ask(c, email)
    first, second = map(token_from, outbox)
    assert c.post("/api/auth/password-reset/check", json={"token": first}).status_code == 400
    assert c.post("/api/auth/password-reset/check", json={"token": second}).status_code == 204


def test_expired_link(client, outbox):
    c = client()
    ask(c, account("viewer")[0])
    with Session(get_engine()) as db:
        db.execute(update(PasswordReset).values(expires_at=PasswordReset.created_at - timedelta(minutes=1)))
        db.commit()
    r = c.post("/api/auth/password-reset/confirm", json={"token": token_from(outbox[0]), "password": NEW})
    assert r.status_code == 400


def test_limits(client, outbox):
    c, email = client(), account("viewer")[0]
    answers = [ask(c, email).status_code for _ in range(11)]
    assert len(outbox) == 3  # emails per account
    assert answers[:10] == [202] * 10 and answers[10] == 429  # requests per address


def test_changing_the_password_cancels_links_and_tells_the_owner(client, outbox):
    email, old = account("viewer")
    ask(client(), email)
    token = token_from(outbox[0])
    c = client("viewer")
    assert c.put("/api/account/password", json={"current": old, "next": NEW}).status_code == 204
    assert outbox[-1]["subject"] == "Your Agric CoP password was changed"
    assert c.post("/api/auth/password-reset/check", json={"token": token}).status_code == 400


def test_mail_failure_does_not_fail_the_request(client, monkeypatch):
    def broken(*_):
        raise smtplib.SMTPAuthenticationError(535, b"bad credentials")

    monkeypatch.setattr(mail, "send", broken)
    assert ask(client(), account("viewer")[0]).status_code == 202


class FakeSMTP:
    instances: list["FakeSMTP"] = []

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.calls = host, port, []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, msg):
        self.calls.append(("send", msg["From"], msg["To"], msg["Subject"]))


@pytest.mark.parametrize("security, cls, expected", [
    ("starttls", "SMTP", ["starttls", ("login", "portal", "secret")]),
    ("ssl", "SMTP_SSL", [("login", "portal", "secret")]),
    ("none", "SMTP", [("login", "portal", "secret")]),
])
def test_smtp_settings(monkeypatch, security, cls, expected):
    s = get_settings()
    for k, v in {"smtp_host": "mail.example.org", "smtp_port": 2525, "smtp_security": security, "smtp_username": "portal",
                 "smtp_password": "secret", "mail_from": "Agric CoP <no-reply@example.org>"}.items():
        monkeypatch.setattr(s, k, v)
    FakeSMTP.instances.clear()
    monkeypatch.setattr(smtplib, cls, FakeSMTP)
    mail.send("someone@example.org", "Hello", "Body")
    (server,) = FakeSMTP.instances
    assert (server.host, server.port) == ("mail.example.org", 2525)
    assert server.calls == [*expected, ("send", "Agric CoP <no-reply@example.org>", "someone@example.org", "Hello")]


def test_without_smtp_the_message_is_logged(caplog):
    mail.send("someone@example.org", "Hello", "the link")
    assert "SMTP_HOST is not set" in caplog.text and "the link" in caplog.text
