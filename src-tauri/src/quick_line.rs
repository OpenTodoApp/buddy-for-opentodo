//! The `#project` and `@label` names of a Quick Add line, for an end-to-end encrypted
//! account. Its server holds those names only encrypted, so it cannot match them, and
//! it need not see them. They are taken out here before a line goes anywhere. Dates and
//! everything else stay OpenTodo's to read, when the user lets the server read them.

use serde_json::{json, Value};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

use crate::opentodo_api::{CaptureProjectSuggestion, CaptureSuggestions};

/// The most words chosen with buttons that a line can have, and how long each may be.
const MAX_CHOSEN: usize = 8;
const MAX_CHOSEN_CHARS: usize = 60;
/// The deepest path of projects followed.
const MAX_DEPTH: usize = 24;

/// A word of the line that names one of the account's projects or labels.
#[derive(Debug, PartialEq)]
struct Name {
    kind: &'static str,
    id: String,
    /// What the preview shows.
    text: String,
    /// The label as typed, without the `@`.
    typed: String,
    /// The word's place in the line, in UTF-16 units, as the server counts.
    start: usize,
    end: usize,
}

/// The line with its known names replaced by spaces, so that every other word stays
/// in its place.
#[derive(Debug, PartialEq)]
pub struct Line {
    pub rest: String,
    names: Vec<Name>,
}

/// A line whose words chosen with a button are read by the server, and the typed ones not.
#[derive(Debug, PartialEq)]
pub struct Chosen {
    /// The chosen words, each in its place, with spaces for everything else.
    pub only: String,
    typed: String,
}

impl Chosen {
    /// Puts the typed title back into what was read. A chosen word that was not
    /// understood stays in the title, as it does in OpenTodo.
    pub fn put_title(&self, parsed: &mut Value) {
        let left = parsed["title"].as_str().unwrap_or_default();
        parsed["title"] = squeeze(&format!("{} {left}", self.typed)).into();
    }
}

/// As the interface and OpenTodo compare names.
fn fold(name: &str) -> String {
    name.nfd()
        .filter(|c| !is_combining_mark(*c) && !c.is_whitespace() && !matches!(c, '-' | '_'))
        .flat_map(char::to_lowercase)
        .collect()
}

fn parents<'a>(
    project: &'a CaptureProjectSuggestion,
    all: &'a [CaptureProjectSuggestion],
) -> impl Iterator<Item = &'a CaptureProjectSuggestion> {
    std::iter::successors(Some(project), move |project| {
        let parent = project.parent_id.as_deref()?;
        all.iter().find(|other| other.id == parent)
    })
    .take(MAX_DEPTH)
}

/// The project a word names: by its path, its whole name, or a beginning that no
/// other project shares. Of several, the one nearest the top.
fn project<'a>(
    word: &str,
    all: &'a [CaptureProjectSuggestion],
) -> Option<&'a CaptureProjectSuggestion> {
    let path: Vec<String> = word.strip_prefix('#')?.split('/').map(fold).collect();
    if path.iter().any(String::is_empty) {
        return None;
    }
    let named = |project: &&CaptureProjectSuggestion| {
        let names: Vec<_> = parents(project, all)
            .map(|project| fold(&project.name))
            .collect();
        names.len() >= path.len() && names.iter().zip(path.iter().rev()).all(|(a, b)| a == b)
    };
    all.iter()
        .filter(named)
        .min_by_key(|project| (parents(project, all).count(), project.id.as_str()))
        .or_else(|| {
            let mut starting = all
                .iter()
                .filter(|project| path.len() == 1 && fold(&project.name).starts_with(&path[0]));
            starting.next().filter(|_| starting.next().is_none())
        })
}

/// Finds the names in a line. A word inside double quotes is text, as in OpenTodo.
pub fn take_names(line: &str, known: &CaptureSuggestions) -> Line {
    let quotes = line.matches('"').count() / 2 * 2;
    let mut passed_quotes = 0;
    let mut rest = String::with_capacity(line.len());
    let mut names: Vec<Name> = Vec::new();
    let mut at = 0;
    for piece in line.split_inclusive(char::is_whitespace) {
        let word = piece.trim_end();
        let quoted = passed_quotes < quotes && (passed_quotes % 2 == 1 || word.contains('"'));
        passed_quotes += word.matches('"').count();
        let end = at + word.encode_utf16().count();
        let found = if quoted {
            None
        } else if word.starts_with('#') && names.iter().all(|name| name.kind != "project") {
            project(word, &known.projects).map(|project| Name {
                kind: "project",
                id: project.id.clone(),
                text: project.name.clone(),
                typed: String::new(),
                start: at,
                end,
            })
        } else {
            let typed = word.trim_end_matches([',', ';']).strip_prefix('@');
            typed
                .filter(|typed| !fold(typed).is_empty())
                .and_then(|typed| {
                    let label = known
                        .labels
                        .iter()
                        .find(|label| fold(&label.name) == fold(typed))?;
                    Some(Name {
                        kind: "label",
                        id: label.id.clone(),
                        text: format!("@{}", label.name),
                        typed: typed.to_owned(),
                        start: at,
                        end,
                    })
                })
        };
        match found {
            Some(name) => {
                rest.extend(std::iter::repeat_n(' ', end - at));
                rest.push_str(&piece[word.len()..]);
                names.push(name);
            }
            None => rest.push_str(piece),
        }
        at += piece.encode_utf16().count();
    }
    Line { rest, names }
}

impl Line {
    /// The line as it was typed, when no one but Buddy reads it: all of it is the title.
    pub fn as_typed(&self) -> Value {
        json!({ "title": squeeze(&self.rest), "fields": {}, "chips": [] })
    }

    /// Separates the words the user chose with a button, such as a date from the
    /// calendar, from what was typed. `None` when there are none.
    pub fn take_chosen(&self, chosen: &[String]) -> Option<Chosen> {
        let mut typed: Vec<u16> = self.rest.encode_utf16().collect();
        let mut only = vec![SPACE; typed.len()];
        let mut any = false;
        for words in chosen.iter().take(MAX_CHOSEN) {
            if words.trim().is_empty() || words.chars().count() > MAX_CHOSEN_CHARS {
                continue;
            }
            // A button writes at the end, so the last of several is the chosen one.
            let place = self
                .rest
                .rmatch_indices(words.as_str())
                .map(|(start, _)| start)
                .find(|&start| {
                    let outside = |c: Option<char>| c.is_none_or(char::is_whitespace);
                    outside(self.rest[..start].chars().next_back())
                        && outside(self.rest[start + words.len()..].chars().next())
                });
            if let Some(start) = place {
                let start = self.rest[..start].encode_utf16().count();
                let place = start..start + words.encode_utf16().count();
                only.splice(place.clone(), words.encode_utf16());
                typed[place].fill(SPACE);
                any = true;
            }
        }
        any.then(|| Chosen {
            only: String::from_utf16_lossy(&only),
            typed: squeeze(&String::from_utf16_lossy(&typed)),
        })
    }

    /// Adds the names found to what was read of the rest.
    pub fn add_names(&self, parsed: &mut Value) {
        for name in &self.names {
            if name.kind == "project" {
                parsed["fields"]["project_id"] = name.id.as_str().into();
            } else {
                push(
                    &mut parsed["fields"]["labels"],
                    json!({ "id": name.id, "name": name.typed }),
                );
            }
            push(
                &mut parsed["chips"],
                json!({ "kind": name.kind, "text": name.text, "start": name.start, "end": name.end }),
            );
        }
        if let Some(chips) = parsed["chips"].as_array_mut() {
            chips.sort_by_key(|chip| chip["start"].as_u64());
        }
    }
}

const SPACE: u16 = b' ' as u16;

fn squeeze(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn push(list: &mut Value, item: Value) {
    match list.as_array_mut() {
        Some(items) => items.push(item),
        None => *list = json!([item]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::opentodo_api::CaptureLabelSuggestion;

    fn known() -> CaptureSuggestions {
        let project = |id: &str, name: &str, parent: Option<&str>| CaptureProjectSuggestion {
            id: id.into(),
            name: name.into(),
            parent_id: parent.map(str::to_owned),
            color: None,
            workspace_id: None,
        };
        let label = |id: &str, name: &str| CaptureLabelSuggestion {
            id: id.into(),
            name: name.into(),
            color: None,
            workspace_id: None,
        };
        CaptureSuggestions {
            projects: vec![
                project("home", "Home", None),
                project("work", "Work", None),
                project("work-home", "Home", Some("work")),
                project("cafe", "Café plans", None),
                project("hobby", "Hobby", None),
            ],
            labels: vec![label("errand", "Errand"), label("deep", "Deep work")],
        }
    }

    fn ids(line: &str) -> Vec<String> {
        take_names(line, &known())
            .names
            .into_iter()
            .map(|name| name.id)
            .collect()
    }

    #[test]
    fn finds_projects_as_the_interface_writes_them() {
        assert_eq!(ids("Buy milk #Home"), ["home"]);
        assert_eq!(ids("Buy milk #work/home"), ["work-home"]);
        assert_eq!(ids("Order #cafeplans"), ["cafe"]);
        assert_eq!(ids("Order #caf"), ["cafe"]);
        // Two projects begin with it, or none does.
        assert!(ids("Order #ho").is_empty());
        assert!(ids("Fix #42 and # or #/home").is_empty());
        // The first one counts, as in OpenTodo.
        assert_eq!(ids("#home then #work"), ["home"]);
    }

    #[test]
    fn finds_labels_and_leaves_what_is_quoted() {
        assert_eq!(ids("Read @deep-work, @errand"), ["deep", "errand"]);
        assert!(ids("Write \"#home\" to a@home and @new").is_empty());
        assert!(ids("Say \"meet @errand now\"").is_empty());
        assert_eq!(ids("A 5\" pipe @errand"), ["errand"]);
    }

    #[test]
    fn names_never_reach_the_server_and_places_stay_the_same() {
        let line = "Café 🦷 #Home tomorrow @errand";
        let read = take_names(line, &known());
        assert!(!read.rest.contains("Home") && !read.rest.contains("errand"));
        assert_eq!(
            read.rest.encode_utf16().count(),
            line.encode_utf16().count()
        );
        let units: Vec<u16> = line.encode_utf16().collect();
        let name = &read.names[0];
        assert_eq!(
            String::from_utf16(&units[name.start..name.end]).unwrap(),
            "#Home"
        );
    }

    #[test]
    fn adds_the_names_to_what_was_read() {
        let read = take_names("Buy milk @errand #Home", &known());
        let mut parsed = json!({ "title": "Buy milk", "chips": [{ "kind": "due", "start": 12 }],
            "fields": { "labels": [{ "name": "new" }] } });
        read.add_names(&mut parsed);
        assert_eq!(parsed["fields"]["project_id"], "home");
        assert_eq!(
            parsed["fields"]["labels"],
            json!([{ "name": "new" }, { "id": "errand", "name": "errand" }])
        );
        let kinds: Vec<_> = parsed["chips"]
            .as_array()
            .unwrap()
            .iter()
            .map(|chip| chip["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds, ["label", "due", "project"]);
    }

    #[test]
    fn only_words_chosen_with_a_button_are_shown_to_the_server() {
        let chosen = |words: &[&str]| words.iter().map(|w| (*w).to_owned()).collect::<Vec<_>>();
        let read = take_names("Plan 🦷 today #Home today p1", &known());
        let taken = read.take_chosen(&chosen(&["today", "p1"])).unwrap();
        assert_eq!(taken.only.trim(), "today p1");
        assert_eq!(
            taken.only.encode_utf16().count(),
            read.rest.encode_utf16().count()
        );
        // The chosen one is the last; the word typed in the title stays there.
        let mut parsed = json!({ "title": "", "fields": { "due": {} }, "chips": [] });
        taken.put_title(&mut parsed);
        assert_eq!(parsed["title"], "Plan 🦷 today");
        // What the server did not understand is not lost.
        parsed["title"] = "p1".into();
        taken.put_title(&mut parsed);
        assert_eq!(parsed["title"], "Plan 🦷 today p1");

        // Nothing chosen, part of a word, or words that are no longer in the line.
        for words in [&["to"][..], &["friday"], &[" "], &[]] {
            assert_eq!(read.take_chosen(&chosen(words)), None);
        }
        let long = "a".repeat(MAX_CHOSEN_CHARS + 1);
        let line = take_names(&long, &known());
        assert_eq!(line.take_chosen(&[long]), None);
    }

    #[test]
    fn a_line_no_one_reads_is_the_title() {
        let read = take_names("Buy milk #Home tomorrow p1", &known());
        assert_eq!(read.as_typed()["title"], "Buy milk tomorrow p1");
        assert_eq!(read.as_typed()["fields"], json!({}));
    }
}
