#!/usr/bin/env python3
"""
wOrder SMS-hjälpare för Mac.

Två uppgifter, båda via Meddelanden med AppleScript (inga fönster, ingen Genvägar-app):

1. Liten lokal server (bara 127.0.0.1) som wOrder i webbläsaren anropar när SMS-läget
   "Mac-hjälpprogram" är valt i Settings:

     GET  /health                         -> {"ok": true, "version": ..., "paired": bool}
     POST /send  {"phone", "body"}        -> {"ok": true, "service": "iMessage"|"SMS"} | {"error": "..."}
     POST /pair  {"url", "anonKey"}       -> {"ok": true, "tokenHash": "<sha256 hex>"}

2. Automatiskt utskick: när Macen är kopplad (Settings → Min enhet → "Koppla Macen") hämtar
   hjälparen var tionde sekund SMS som servern köat (rpc mac_sms_poll), skickar dem och
   rapporterar hur det gick (rpc mac_sms_report). Varje hämtning är också Macens puls: är Macen
   av eller sover skickar servern inget och notisen säger det.

Startas av launchd (se install.sh). Logg: ~/Library/Logs/worder-sms.log

Säkerhet: servern lyssnar bara på loopback, och POST /send och /pair kräver att anropet kommer
från wOrder (Origin-headern, som webbsidor inte kan förfalska) och att Host är
127.0.0.1/localhost (skydd mot DNS rebinding). Kopplingen: hjälparen skapar en slumpad nyckel,
sparar den i CONFIG_PATH (bara läsbar för användaren) och ger sidan bara dess sha256, som sidan
sparar i databasen. Nyckeln lämnar aldrig Macen. Supabase-adressen och anon-nyckeln är samma
publika värden som finns i wOrder-sidan.
"""
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = 3
PORT = 47821
ALLOWED_ORIGINS = {
    'https://worder.woso.se',
    'http://localhost:5173',  # vite dev
    'http://localhost:5174',  # vite dev, andra porten
}
ALLOWED_HOSTS = {f'127.0.0.1:{PORT}', f'localhost:{PORT}'}
MAX_BODY = 4000
CONFIG_PATH = os.path.expanduser('~/Library/Application Support/wOrder/config.json')
POLL_SECONDS = 10
SUPABASE_URL_RE = re.compile(r'^https://[a-z0-9]{10,40}\.supabase\.co$')

# iMessage om det redan finns en iMessage-tråd med numret (tråd-id "any;-;+46…",
# äldre macOS "iMessage;-;+46…"), annars SMS. På Mac faller iMessage inte
# tillbaka till SMS av sig själv, så ett nytt/okänt nummer får alltid SMS.
# Tredje argumentet "dry" = välj tjänst men skicka inte (för test).
# Returnerar tjänsten som användes: "iMessage" eller "SMS".
APPLESCRIPT = '''
on run argv
  set phoneNum to item 1 of argv
  set msg to item 2 of argv
  set dryRun to ((count of argv) > 2 and item 3 of argv is "dry")
  tell application "Messages"
    set useIMessage to false
    repeat with chatId in {"any;-;" & phoneNum, "iMessage;-;" & phoneNum}
      try
        set c to chat id (contents of chatId)
        if (service type of account of c) is iMessage then set useIMessage to true
      end try
      if useIMessage then exit repeat
    end repeat
    set svc to missing value
    if not useIMessage then
      try
        set svc to 1st account whose service type = SMS and enabled is true
      end try
    end if
    if svc is missing value then set svc to 1st account whose service type = iMessage
    if not dryRun then send msg to participant phoneNum of svc
    return (service type of svc) as text
  end tell
end run
'''

send_lock = threading.Lock()
config_lock = threading.Lock()


def log(msg):
    sys.stderr.write('%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), msg))
    sys.stderr.flush()


def normalize_phone(raw):
    """'+46 76-219 17 89' / '076-219 17 89' -> '+46762191789' (samma form som
    Meddelandens tråd-id). Svenska nummer antas när landsnummer saknas.
    None om det inte ser ut som ett nummer."""
    phone = re.sub(r'[\s\-().]', '', str(raw or ''))
    if phone.startswith('00'):
        phone = '+' + phone[2:]
    elif phone.startswith('0'):
        phone = '+46' + phone[1:]
    return phone if re.fullmatch(r'\+\d{6,15}', phone) else None


def send_sms(phone, body, dry_run=False):
    """Skickar och returnerar tjänsten som användes ("iMessage"/"SMS")."""
    args = ['/usr/bin/osascript', '-', phone, body] + (['dry'] if dry_run else [])
    with send_lock:
        r = subprocess.run(
            args,
            input=APPLESCRIPT, capture_output=True, text=True, timeout=30,
        )
    if r.returncode != 0:
        err = (r.stderr or r.stdout).strip()
        if '-1743' in err:
            err = 'Mac-hjälparen saknar behörighet att styra Meddelanden (Systeminställningar → Integritet och säkerhet → Automatisering)'
        raise RuntimeError(err or f'osascript exit {r.returncode}')
    return r.stdout.strip()


# ── Kopplingen till wOrder (automatiskt utskick) ─────────────────────────────

def load_config():
    try:
        with open(CONFIG_PATH) as f:
            c = json.load(f)
        if c.get('url') and c.get('anon_key') and c.get('token'):
            return c
    except (OSError, ValueError):
        pass
    return None


def save_config(url, anon_key):
    """Ny nyckel varje gång Macen kopplas. Returnerar nyckelns sha256 (hex)."""
    token = secrets.token_urlsafe(32)
    os.makedirs(os.path.dirname(CONFIG_PATH), exist_ok=True)
    tmp = CONFIG_PATH + '.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump({'url': url, 'anon_key': anon_key, 'token': token}, f)
    os.replace(tmp, CONFIG_PATH)
    return hashlib.sha256(token.encode()).hexdigest()


def rpc(config, fn, args):
    req = urllib.request.Request(
        f"{config['url']}/rest/v1/rpc/{fn}",
        data=json.dumps(args).encode(),
        headers={
            'apikey': config['anon_key'],
            'Authorization': f"Bearer {config['anon_key']}",
            'Content-Type': 'application/json',
        },
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=20) as res:
        text = res.read().decode() or 'null'
    return json.loads(text)


def poll_once(config):
    jobs = rpc(config, 'mac_sms_poll', {'p_token': config['token'], 'p_version': VERSION}) or []
    for job in jobs:
        phone = normalize_phone(job.get('phone'))
        body = str(job.get('body') or '')
        ok, service, error = False, None, None
        if not phone:
            error = 'Ogiltigt telefonnummer'
        elif not body.strip() or len(body) > MAX_BODY:
            error = 'Tomt eller för långt meddelande'
        else:
            try:
                service = send_sms(phone, body)
                ok = True
            except subprocess.TimeoutExpired:
                error = 'Meddelanden svarade inte'
            except RuntimeError as e:
                error = str(e)
        log(f"auto {job.get('id')} to {phone}: " + (f'sent via {service}' if ok else f'failed: {error}'))
        # Svaret måste fram: annars tror servern att SMS:et aldrig gick
        for attempt in range(3):
            try:
                rpc(config, 'mac_sms_report', {
                    'p_token': config['token'], 'p_job_id': job['id'], 'p_ok': ok,
                    'p_service': service, 'p_error': error,
                })
                break
            except Exception as e:  # noqa: BLE001
                log(f"report {job.get('id')} failed (try {attempt + 1}): {e}")
                time.sleep(5)


def poll_loop():
    wait = POLL_SECONDS
    while True:
        with config_lock:
            config = load_config()
        if config:
            try:
                poll_once(config)
                wait = POLL_SECONDS
            except urllib.error.HTTPError as e:
                detail = e.read().decode(errors='replace')[:200]
                # Fel nyckel = Macen har kopplats bort eller kopplats om från en annan Mac
                wait = 300 if 'Fel nyckel' in detail else 60
                log(f'poll HTTP {e.code}: {detail}')
            except Exception as e:  # noqa: BLE001 (nätet nere, Macen vaknade nyss …)
                wait = 30
                log(f'poll failed: {e}')
        time.sleep(wait)


# ── Lokala servern ───────────────────────────────────────────────────────────

class Handler(BaseHTTPRequestHandler):
    server_version = 'worder-sms/1'

    def log_message(self, fmt, *args):
        sys.stderr.write('%s %s\n' % (self.log_date_time_string(), fmt % args))

    def _origin_ok(self):
        return self.headers.get('Origin') in ALLOWED_ORIGINS and self.headers.get('Host') in ALLOWED_HOSTS

    def _reply(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        origin = self.headers.get('Origin')
        if origin in ALLOWED_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json_body(self):
        if not self.headers.get('Content-Type', '').startswith('application/json'):
            return None, (415, {'error': 'Expected JSON'})
        try:
            length = int(self.headers.get('Content-Length') or 0)
            return json.loads(self.rfile.read(min(length, MAX_BODY * 4)) or b'{}'), None
        except (ValueError, json.JSONDecodeError):
            return None, (400, {'error': 'Invalid JSON'})

    def do_OPTIONS(self):
        if not self._origin_ok():
            return self._reply(403, {'error': 'Origin not allowed'})
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', self.headers['Origin'])
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        # Chrome: Private/Local Network Access från en publik https-sida
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Vary', 'Origin')
        self.end_headers()

    def do_GET(self):
        if self.path != '/health':
            return self._reply(404, {'error': 'Not found'})
        if not self._origin_ok() and self.headers.get('Origin') is not None:
            return self._reply(403, {'error': 'Origin not allowed'})
        self._reply(200, {'ok': True, 'version': VERSION, 'paired': load_config() is not None})

    def do_POST(self):
        if self.path not in ('/send', '/pair'):
            return self._reply(404, {'error': 'Not found'})
        if not self._origin_ok():
            return self._reply(403, {'error': 'Origin not allowed'})
        data, err = self._json_body()
        if err:
            return self._reply(*err)
        if self.path == '/pair':
            return self._pair(data)

        phone = normalize_phone(data.get('phone'))
        body = str(data.get('body') or '')
        if not phone:
            return self._reply(400, {'error': 'Ogiltigt telefonnummer'})
        if not body.strip() or len(body) > MAX_BODY:
            return self._reply(400, {'error': 'Tomt eller för långt meddelande'})

        try:
            service = send_sms(phone, body)
        except subprocess.TimeoutExpired:
            return self._reply(504, {'error': 'Meddelanden svarade inte'})
        except RuntimeError as e:
            sys.stderr.write(f'send to {phone} failed: {e}\n')
            return self._reply(500, {'error': str(e)})
        sys.stderr.write(f'sent to {phone} via {service} ({len(body)} chars)\n')
        self._reply(200, {'ok': True, 'service': service})

    def _pair(self, data):
        url = str(data.get('url') or '').rstrip('/')
        anon_key = str(data.get('anonKey') or '')
        if not SUPABASE_URL_RE.match(url):
            return self._reply(400, {'error': 'Ogiltig Supabase-adress'})
        if not (20 <= len(anon_key) <= 2000) or not re.fullmatch(r'[A-Za-z0-9._\-]+', anon_key):
            return self._reply(400, {'error': 'Ogiltig nyckel'})
        with config_lock:
            token_hash = save_config(url, anon_key)
        log(f'paired with {url}')
        self._reply(200, {'ok': True, 'tokenHash': token_hash})


if __name__ == '__main__':
    threading.Thread(target=poll_loop, daemon=True).start()
    server = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    log(f'worder-sms v{VERSION} listening on 127.0.0.1:{PORT}')
    server.serve_forever()
