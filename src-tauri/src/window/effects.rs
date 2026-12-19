use crate::config::store::{GlassMode, ThemeMode};
use tauri::WebviewWindow;

pub fn apply_window_glass(window: &WebviewWindow, mode: &GlassMode, theme: &ThemeMode) {
    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{
            apply_vibrancy, clear_vibrancy, NSVisualEffectMaterial, NSVisualEffectState,
        };
        let _ = theme;
        match mode {
            GlassMode::Solid => {
                let _ = clear_vibrancy(window);
            }
            GlassMode::Liquid | GlassMode::Frosted => {
                let material = match mode {
                    GlassMode::Liquid => NSVisualEffectMaterial::UnderWindowBackground,
                    _ => NSVisualEffectMaterial::Sidebar,
                };
                let _ = clear_vibrancy(window);
                let _ = apply_vibrancy(
                    window,
                    material,
                    Some(NSVisualEffectState::FollowsWindowActiveState),
                    Some(12.0),
                );
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{
            apply_acrylic, apply_mica, clear_acrylic, clear_mica,
        };
        let dark = match theme {
            ThemeMode::Dark => Some(true),
            ThemeMode::Light => Some(false),
            ThemeMode::System => None,
        };
        let _ = clear_acrylic(window);
        let _ = clear_mica(window);
        match mode {
            GlassMode::Solid => {}
            GlassMode::Liquid => {
                if apply_acrylic(window, None).is_err() {
                    let _ = apply_mica(window, dark);
                }
            }
            GlassMode::Frosted => {
                if apply_mica(window, dark).is_err() {
                    let _ = apply_acrylic(window, None);
                }
            }
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (window, mode, theme);
    }
}
