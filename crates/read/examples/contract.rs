//! Writes the values that `web/src/contracts.ts` must repeat, as one JSON
//! object. `web/src/contracts.test.ts` compares the two sides.
//!
//! Usage: `cargo run -p zipscope-read --example contract -- <out.json>`
//!
//! It is an example, so the shipped wasm does not hold the names. It is in this
//! crate, because no dev-dependency of the core can use the C zstd library.

use serde_json::{Value, json};
use zipscope_core::contract::{
    self, Column, NameSource, State, TimeKind, encryption, health, marks,
};
use zipscope_core::health::{BOMB_MIN_BYTES, BOMB_RATIO};
use zipscope_core::query::SortColumn;
use zipscope_core::view::tree_record;
use zipscope_layout::{Kind, Label, Zip64};
use zipscope_read::local::mismatch;
use zipscope_read::sanitize::{Skip, renamed};

/// The constants of a module, by name. Add a new constant to the list by hand:
/// the compiler does not find one that is missing.
macro_rules! constants {
    ($module:ident: $($name:ident)*) => {
        Value::from_iter([$((stringify!($name), json!($module::$name))),*])
    };
}

/// The values of an enum, by the name of the variant in upper case with
/// underscores. A variant that is not in the list does not compile.
macro_rules! variants {
    ($kind:ident: $($name:ident)*) => {{
        let _ = |kind: $kind| match kind {
            $($kind::$name => (),)*
        };
        Value::from_iter([$((upper(stringify!($name)), $kind::$name as u32)),*])
    }};
}

fn upper(name: &str) -> String {
    let mut out = String::new();
    for letter in name.chars() {
        if letter.is_uppercase() && !out.is_empty() {
            out.push('_');
        }
        out.push(letter.to_ascii_uppercase());
    }
    out
}

/// The first and the last code point of each range that matches `test`.
fn ranges(test: fn(u32) -> bool) -> Vec<[u32; 2]> {
    let mut ranges: Vec<[u32; 2]> = Vec::new();
    for code in (0..=0x10_ffff).filter(|&code| test(code)) {
        match ranges.last_mut() {
            Some(last) if last[1] + 1 == code => last[1] = code,
            _ => ranges.push([code, code]),
        }
    }
    ranges
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let out = std::env::args()
        .nth(1)
        .ok_or("usage: contract <out.json>")?;
    let values = json!({
        "layout": constants!(contract: LAYOUT_VERSION PAGE_ROWS PAGE_BYTES CHUNK_BITS CHUNK_BYTES
            NONE FOLDER_TAG FOLDER_RECORD_BYTES ROLLUP_RECORD_BYTES TREE_RECORD_WORDS
            SORT_DESCENDING LARGEST_FILES),
        "HEALTH_FIELDS": health::FIELDS,
        "EXTRACT_CONFIRM_RATIO": BOMB_RATIO,
        "EXTRACT_RATIO_MIN_BYTES": BOMB_MIN_BYTES,
        "TreeOrder": {
            "ARCHIVE": contract::TREE_ORDER_ARCHIVE,
            "NAME": contract::TREE_ORDER_NAME,
        },
        "State": variants!(State: Opening Parsing Complete Cancelled Failed Paused),
        "NameSource": variants!(NameSource: Utf8Flag Utf8 UnicodePath Cp437 Lossy),
        "TimeKind": variants!(TimeKind: None Dos Extended Ntfs Unix),
        "Encryption": constants!(encryption: NONE ZIP_CRYPTO AES_128 AES_192 AES_256 OTHER
            AES_UNKNOWN AE2),
        "Marks": constants!(marks: DUPLICATE_NAME DEPTH_CAP BOMB_RATIO OVERLAP RAW_NAME_KEPT
            FOLDER_CAP CONTROL_NAME WRAPPED_OFFSET),
        "HealthField": constants!(health:
            DECLARED_ENTRIES COUNT_MISMATCH DUPLICATE_ROWS DUPLICATE_EXAMPLE BOMB_ROWS
            BOMB_EXAMPLE OVERLAP_ROWS OVERLAP_EXAMPLE DEPTH_CAP_ROWS DEPTH_CAP_EXAMPLE
            FOLDER_CAP_ROWS FOLDER_CAP_EXAMPLE PRELUDE_BYTES EPILOGUE_BYTES OVERLAPS_CHECKED
            ENCRYPTED DUPLICATES_CHECKED CONTROL_NAME_ROWS CONTROL_NAME_EXAMPLE WRAPPED_ROWS
            WRAPPED_EXAMPLE COMMENT_DECLARED COMMENT_PRESENT END_SKIPPED END_OTHERS
            END_UNCHECKED END_SECOND_DIRECTORY COUNT_WRAPPED INTO_DIRECTORY_ROWS
            INTO_DIRECTORY_EXAMPLE OVERLAP_DATA_ROWS OVERLAP_DATA_EXAMPLE END_DECLARED_DIRECTORY
            END_FOUND_DIRECTORY END_EARLIER_RECORDS END_EARLIER_RECORD END_EARLIER_DIRECTORY),
        "TreeInfo": constants!(tree_record: LEVEL_MASK CHAIN_SHIFT CHAIN_MASK HAS_CHILDREN EXPANDED),
        "SortColumn": variants!(SortColumn: Archive Name Size Compressed Ratio Method Modified),
        "LocalMismatch": constants!(mismatch: NAME SIZES CRC METHOD),
        "RegionKind": variants!(Kind: Prelude Entries Gap Directory Zip64Record Zip64Locator
            EndRecord Epilogue),
        "RegionLabel": variants!(Label: None WindowsProgram LinuxProgram MacProgram ShellScript
            ApkSigningBlock Zeros LocalHeader DirectoryRecord EndRecord),
        "Zip64Use": variants!(Zip64: None Used Ignored),
        "ExtractSkip": variants!(Skip: Traversal Absolute DriveLetter Nul Link TooLong TooDeep
            NoName Encrypted Method LocalHeader Verify Write Memory Cancelled),
        "Renamed": constants!(renamed: RESERVED CHARACTERS TRAILING TRUNCATED COLLISION),
        "columns": Column::ALL.map(|column| (format!("{column:?}"), column.width())),
        "marked": ranges(zipscope_marks::always_marked),
        "attached": ranges(|code| {
            zipscope_marks::is_joiner(code) || zipscope_marks::is_variation(code)
        }),
    });
    std::fs::write(out, values.to_string())?;
    Ok(())
}
