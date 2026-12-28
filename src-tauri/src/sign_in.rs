//! Signing in with an e-mail and a password, the way OpenTodo documents it for
//! command-line clients: open a session, create an API token, and sign out.
//! Only the token is kept. The password and the session cookie are never
//! stored or logged.

use std::{sync::Mutex, time::Duration};

use opentodo_core::ServerOrigin;
use reqwest::{header, Client, Response, StatusCode};
use serde_json::{json, Value};

use crate::account::{self, ConnectionResult};

const SESSION_COOKIE: &str = "opentodo_session";
const MAX_RESPONSE_BYTES: usize = 64 * 1024;

/// A sign-in that waits for the second factor. The challenge stays here, so the
/// window cannot send a code anywhere but to the server that asked for it.
#[derive(Clone)]
pub struct Pending {
    origin: ServerOrigin,
    challenge: String,
}

static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

/// Returns the account, or `None` when the server asks for a code first.
pub async fn start(
    url: &str,
    email: &str,
    password: &str,
) -> Result<Option<ConnectionResult>, String> {
    set_pending(None);
    let origin = ServerOrigin::parse(url).map_err(str::to_owned)?;
    if origin.is_plain_http() {
        return Err(
            "Signing in with a password needs HTTPS. Use an API token for this address.".into(),
        );
    }
    let email = email.trim();
    if email.is_empty() || email.len() > 320 || password.is_empty() || password.len() > 1024 {
        return Err("Enter your e-mail address and password.".into());
    }
    let client = client()?;
    match log_in(&client, origin.as_str(), email, password).await? {
        Step::Session(cookie) => finish(&client, origin, &cookie).await.map(Some),
        Step::Code(challenge) => {
            set_pending(Some(Pending { origin, challenge }));
            Ok(None)
        }
    }
}

/// Completes a sign-in with a code from the authenticator app or a recovery code.
pub async fn verify_code(code: &str) -> Result<ConnectionResult, String> {
    let pending = PENDING
        .lock()
        .ok()
        .and_then(|pending| pending.clone())
        .ok_or("Sign in again.")?;
    let code = code.trim();
    if code.is_empty() || code.len() > 64 {
        return Err("Enter the code.".into());
    }
    let client = client()?;
    let cookie = send_code(&client, pending.origin.as_str(), &pending.challenge, code).await?;
    set_pending(None);
    finish(&client, pending.origin, &cookie).await
}

fn set_pending(next: Option<Pending>) {
    if let Ok(mut pending) = PENDING.lock() {
        *pending = next;
    }
}

fn client() -> Result<Client, String> {
    Client::builder()
        .https_only(!cfg!(test))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .user_agent("Buddy for OpenTodo")
        .build()
        .map_err(|_| "Could not initialize the connection".to_owned())
}

/// Turns the session into a saved token, and always ends the session.
async fn finish(
    client: &Client,
    origin: ServerOrigin,
    cookie: &str,
) -> Result<ConnectionResult, String> {
    let result = async {
        let token = create_token(client, origin.as_str(), cookie).await?;
        match account::connect(origin.as_str(), &token.secret, false).await {
            Ok(account) => Ok(account),
            Err(message) => {
                revoke(client, origin.as_str(), &token).await;
                Err(message)
            }
        }
    }
    .await;
    log_out(client, origin.as_str(), cookie).await;
    result
}

enum Step {
    Session(String),
    Code(String),
}

struct NewToken {
    id: String,
    secret: String,
}

async fn log_in(client: &Client, base: &str, email: &str, password: &str) -> Result<Step, String> {
    let response = send(
        client
            .post(format!("{base}/api/v1/auth/login"))
            .json(&json!({ "email": email, "password": password })),
    )
    .await?;
    let cookie = session_cookie(&response);
    let body = read(response).await?;
    if body["mfaRequired"] == true {
        return body["challenge"]
            .as_str()
            .map(|challenge| Step::Code(challenge.to_owned()))
            .ok_or_else(|| "The server did not say how to continue.".into());
    }
    cookie
        .map(Step::Session)
        .ok_or_else(|| "The server did not open a session.".into())
}

async fn send_code(
    client: &Client,
    base: &str,
    challenge: &str,
    code: &str,
) -> Result<String, String> {
    let response = send(
        client
            .post(format!("{base}/api/v1/auth/mfa"))
            .json(&code_body(challenge, code)),
    )
    .await?;
    let cookie = session_cookie(&response);
    read(response).await?;
    cookie.ok_or_else(|| "The server did not open a session.".into())
}

/// An authenticator code is six digits; anything else is a recovery code.
fn code_body(challenge: &str, code: &str) -> Value {
    let digits: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if digits.len() == 6 && digits.bytes().all(|byte| byte.is_ascii_digit()) {
        json!({ "challenge": challenge, "code": digits })
    } else {
        json!({ "challenge": challenge, "recoveryCode": code })
    }
}

async fn create_token(client: &Client, base: &str, cookie: &str) -> Result<NewToken, String> {
    // Checked first, so that no token is created for an account Buddy refuses.
    let me = read(
        send(
            client
                .get(format!("{base}/api/v1/me"))
                .header(header::COOKIE, cookie_header(cookie)?),
        )
        .await?,
    )
    .await?;
    if me["encryption"]["enabled"] == true {
        return Err(
            "End-to-end encrypted accounts are not supported by Buddy yet. Use the OpenTodo PWA."
                .into(),
        );
    }
    let body = read(
        send(
            client
                .post(format!("{base}/api/v1/tokens"))
                .header(header::COOKIE, cookie_header(cookie)?)
                .json(&json!({ "name": token_name(), "scope": "full" })),
        )
        .await?,
    )
    .await?;
    new_token(&body).ok_or_else(|| "The server did not return the new token.".into())
}

/// The id goes into the path that revokes the token, so it is checked first.
fn new_token(body: &Value) -> Option<NewToken> {
    let id = body["token"]["id"].as_str()?;
    let secret = body["secret"].as_str()?;
    let safe = !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    safe.then(|| NewToken {
        id: id.to_owned(),
        secret: secret.to_owned(),
    })
}

/// The name shown in OpenTodo's list of API tokens.
fn token_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "Buddy (macOS)",
        "windows" => "Buddy (Windows)",
        "linux" => "Buddy (Linux)",
        _ => "Buddy",
    }
}

async fn revoke(client: &Client, base: &str, token: &NewToken) {
    // Best effort: a token that could not be revoked is listed in OpenTodo.
    let _ = client
        .delete(format!("{base}/api/v1/tokens/{}", token.id))
        .bearer_auth(&token.secret)
        .send()
        .await;
}

async fn log_out(client: &Client, base: &str, cookie: &str) {
    if let Ok(cookie) = cookie_header(cookie) {
        // Best effort: the sign-in has already succeeded or failed.
        let _ = client
            .post(format!("{base}/api/v1/auth/logout"))
            .header(header::COOKIE, cookie)
            .send()
            .await;
    }
}

fn cookie_header(value: &str) -> Result<header::HeaderValue, String> {
    let mut header = header::HeaderValue::from_str(&format!("{SESSION_COOKIE}={value}"))
        .map_err(|_| "The server sent an invalid session.".to_owned())?;
    header.set_sensitive(true);
    Ok(header)
}

fn session_cookie(response: &Response) -> Option<String> {
    response
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .find_map(cookie_value)
}

fn cookie_value(set_cookie: &str) -> Option<String> {
    let value = set_cookie
        .split(';')
        .next()?
        .trim()
        .strip_prefix(SESSION_COOKIE)?
        .strip_prefix('=')?;
    (!value.is_empty()).then(|| value.to_owned())
}

async fn send(request: reqwest::RequestBuilder) -> Result<Response, String> {
    request.send().await.map_err(|error| {
        if error.is_timeout() {
            "The server took too long to answer.".into()
        } else {
            "Could not reach the server securely.".into()
        }
    })
}

/// Reads a bounded JSON answer, turning a refusal into words of Buddy's own.
async fn read(mut response: Response) -> Result<Value, String> {
    let status = response.status();
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the server's answer".to_owned())?
    {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("The server's answer is too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    let value: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    if status.is_success() {
        return Ok(value);
    }
    Err(refusal(status, value["error"]["code"].as_str().unwrap_or("")).into())
}

fn refusal(status: StatusCode, code: &str) -> &'static str {
    match code {
        "invalid_credentials" => "Wrong e-mail address or password.",
        "mfa_code_invalid" => "That code was not accepted.",
        "account_locked" | "rate_limited" => "Too many attempts. Wait a few minutes and try again.",
        "account_deactivated" => "This account has been deactivated.",
        "sso_required" => "This server requires single sign-on. Use an API token instead.",
        "mfa_enrolment_required" => {
            "This server requires two-factor authentication. Set it up in OpenTodo, then sign in again."
        }
        _ if status == StatusCode::UNAUTHORIZED => "The sign-in expired. Start again.",
        _ => "The server refused the sign-in. You can use an API token instead.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_only_the_session_cookie() {
        assert_eq!(
            cookie_value("opentodo_session=abc; Path=/; HttpOnly"),
            Some("abc".into())
        );
        assert_eq!(cookie_value("opentodo_session_x=abc"), None);
        assert_eq!(cookie_value("opentodo_session=; Max-Age=0"), None);
        assert_eq!(cookie_value("ot_trust=abc"), None);
    }

    #[test]
    fn tells_an_authenticator_code_from_a_recovery_code() {
        assert_eq!(code_body("c", "123 456")["code"], "123456");
        assert_eq!(code_body("c", "abcd-efgh")["recoveryCode"], "abcd-efgh");
        assert!(code_body("c", "123456").get("recoveryCode").is_none());
    }

    #[test]
    fn reads_the_new_token() {
        let body = |id| json!({ "secret": "invented", "token": { "id": id } });
        let token = new_token(&body("10eecb44-237c-4813-a33a-4b8874299ee7")).unwrap();
        assert_eq!(token.id, "10eecb44-237c-4813-a33a-4b8874299ee7");
        assert_eq!(token.secret, "invented");
        assert!(new_token(&body("../me")).is_none());
        assert!(new_token(&body("")).is_none());
    }

    #[test]
    fn a_password_is_not_sent_over_plain_http() {
        let result = tauri::async_runtime::block_on(start(
            "http://192.168.1.4:8080",
            "a@example.test",
            "invented",
        ));
        assert!(result.err().unwrap().contains("needs HTTPS"));
    }
}
