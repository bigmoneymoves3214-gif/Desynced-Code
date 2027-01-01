pub mod attachments;
pub mod binary;
pub mod builtin_mcp;
#[cfg(any(feature = "desktop", test))]
mod chat_file;
pub mod chat_links;
pub mod computer;
pub mod code_intelligence;
pub mod credentials;
#[cfg(feature = "desktop")]
mod desktop;
#[cfg(feature = "desktop")]
mod dictation;
pub mod dispatch;
pub mod engine;
pub mod external_chats;
pub mod history;
#[cfg(test)]
mod integration_tests;
pub mod lab;
pub mod mcp;
pub mod mcp_discovery;
#[cfg(feature = "desktop")]
mod mini;
pub mod permissions;
pub mod providers;
pub mod project_context;
mod reasoning;
pub mod research;
pub mod skills;
pub mod store;
pub mod tools;
pub mod types;
pub mod vm;
mod web_search;
pub mod workflows;
#[cfg(feature = "desktop")]
pub use desktop::run;
