pub mod binary;
pub mod builtin_mcp;
pub mod computer;
pub mod credentials;
#[cfg(feature = "desktop")]
mod desktop;
pub mod dispatch;
pub mod engine;
pub mod external_chats;
#[cfg(test)]
mod integration_tests;
pub mod lab;
pub mod mcp;
pub mod mcp_discovery;
pub mod permissions;
pub mod providers;
pub mod research;
pub mod skills;
pub mod store;
pub mod tools;
pub mod types;
pub mod vm;
pub mod workflows;
#[cfg(feature = "desktop")]
pub use desktop::run;
