use std::fs;

/// Read a file the user picked in the open dialog.
#[tauri::command]
fn read_file(path: String) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 16 * 1024 * 1024 {
        return Err("Datei ist zu groß (max. 16 MB)".into());
    }
    fs::read(&path).map_err(|e| e.to_string())
}

/// Write the converted song to the path the user picked in the save dialog.
#[tauri::command]
fn save_file(path: String, data: Vec<u8>) -> Result<(), String> {
    fs::write(&path, data).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![read_file, save_file])
        .run(tauri::generate_context!())
        .expect("error while running PT3SNG");
}
