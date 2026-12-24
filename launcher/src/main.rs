#![windows_subsystem = "windows"]

use std::cell::RefCell;
use std::collections::HashMap;
use std::env;
use std::ffi::{c_void, OsStr};
use std::fs;
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::ptr;
use std::thread;
use std::time::{Duration, Instant};

const IMAGE_ICON: u32 = 1;
const LR_LOADFROMFILE: u32 = 0x0010;
const WM_SETICON: u32 = 0x0080;
const ICON_SMALL: usize = 0;
const ICON_BIG: usize = 1;

const COINIT_APARTMENTTHREADED: u32 = 0x2;
const VT_LPWSTR: u16 = 31;
const APP_USER_MODEL_ID: &str = "Flownet.Browser";

// Raw Input Precision Touchpad 4-finger tap constants
const HWND_MESSAGE: isize = -3;
const WM_INPUT: u32 = 0x00FF;
const RID_INPUT: u32 = 0x1000_0003;
const RIDI_PREPARSEDDATA: u32 = 0x2000_0005;
const RIDEV_INPUTSINK: u32 = 0x0000_0100;
const RIM_TYPEHID: u32 = 2;
const HID_USAGE_PAGE_GENERIC: u16 = 0x01;
const HID_USAGE_GENERIC_X: u16 = 0x30;
const HID_USAGE_GENERIC_Y: u16 = 0x31;
const HID_USAGE_PAGE_DIGITIZER: u16 = 0x0D;
const HID_USAGE_DIGITIZER_TOUCH_PAD: u16 = 0x05;
const HID_USAGE_DIGITIZER_TIP_SWITCH: u16 = 0x42;
const HID_USAGE_DIGITIZER_CONTACT_ID: u16 = 0x51;
const HIDP_INPUT: i32 = 0;
const HIDP_STATUS_SUCCESS: i32 = 0x0011_0000;
const INPUT_KEYBOARD: u32 = 1;
const KEYEVENTF_KEYUP: u32 = 0x0002;
const VK_F20: u16 = 0x83;
const QS_ALLINPUT: u32 = 0x04FF;
const PM_REMOVE: u32 = 0x0001;
const WAIT_OBJECT_0: u32 = 0;

// Windows Job Object constants to ensure full child process-tree cleanup on exit
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: i32 = 9;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

#[repr(C)]
struct IO_COUNTERS {
    read_operation_count: u64,
    write_operation_count: u64,
    other_operation_count: u64,
    read_transfer_count: u64,
    write_transfer_count: u64,
    other_transfer_count: u64,
}

#[repr(C)]
struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
    per_process_user_time_limit: i64,
    per_job_user_time_limit: i64,
    limit_flags: u32,
    minimum_working_set_size: usize,
    maximum_working_set_size: usize,
    active_process_limit: u32,
    affinity: usize,
    priority_class: u32,
    scheduling_class: u32,
}

#[repr(C)]
struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    basic_limit_information: JOBOBJECT_BASIC_LIMIT_INFORMATION,
    io_info: IO_COUNTERS,
    process_memory_limit: usize,
    job_memory_limit: usize,
    peak_process_memory_used: usize,
    peak_job_memory_used: usize,
}

#[repr(C)]
struct GUID {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[repr(C)]
struct PROPERTYKEY {
    fmtid: GUID,
    pid: u32,
}

#[repr(C)]
struct PROPVARIANT {
    vt: u16,
    reserved1: u16,
    reserved2: u16,
    reserved3: u16,
    pwsz_val: *const u16,
    _pad: usize,
}

#[repr(C)]
struct IPropertyStoreVtbl {
    query_interface:
        unsafe extern "system" fn(*mut IPropertyStore, *const GUID, *mut *mut c_void) -> i32,
    add_ref: unsafe extern "system" fn(*mut IPropertyStore) -> u32,
    release: unsafe extern "system" fn(*mut IPropertyStore) -> u32,
    get_count: unsafe extern "system" fn(*mut IPropertyStore, *mut u32) -> i32,
    get_at: unsafe extern "system" fn(*mut IPropertyStore, u32, *mut PROPERTYKEY) -> i32,
    get_value:
        unsafe extern "system" fn(*mut IPropertyStore, *const PROPERTYKEY, *mut PROPVARIANT) -> i32,
    set_value: unsafe extern "system" fn(
        *mut IPropertyStore,
        *const PROPERTYKEY,
        *const PROPVARIANT,
    ) -> i32,
    commit: unsafe extern "system" fn(*mut IPropertyStore) -> i32,
}

#[repr(C)]
struct IPropertyStore {
    lp_vtbl: *const IPropertyStoreVtbl,
}

const IID_IPROPERTYSTORE: GUID = GUID {
    data1: 0x886d8eeb,
    data2: 0x8cf2,
    data3: 0x4446,
    data4: [0x8d, 0x02, 0xcd, 0xba, 0x1d, 0xbd, 0xcf, 0x99],
};

const FMTID_APP_USER_MODEL: GUID = GUID {
    data1: 0x9F4C2855,
    data2: 0x9F79,
    data3: 0x4B39,
    data4: [0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3],
};

const PKEY_APP_USER_MODEL_RELAUNCH_COMMAND: PROPERTYKEY = PROPERTYKEY {
    fmtid: FMTID_APP_USER_MODEL,
    pid: 2,
};
const PKEY_APP_USER_MODEL_RELAUNCH_ICON_RESOURCE: PROPERTYKEY = PROPERTYKEY {
    fmtid: FMTID_APP_USER_MODEL,
    pid: 3,
};
const PKEY_APP_USER_MODEL_RELAUNCH_DISPLAY_NAME_RESOURCE: PROPERTYKEY = PROPERTYKEY {
    fmtid: FMTID_APP_USER_MODEL,
    pid: 4,
};
const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
    fmtid: FMTID_APP_USER_MODEL,
    pid: 5,
};

#[repr(C)]
struct WNDCLASSEXW {
    cb_size: u32,
    style: u32,
    lpfn_wnd_proc: Option<unsafe extern "system" fn(isize, u32, usize, isize) -> isize>,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: isize,
    h_icon: isize,
    h_cursor: isize,
    hbr_background: isize,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
    h_icon_sm: isize,
}

#[repr(C)]
struct POINT {
    x: i32,
    y: i32,
}

#[repr(C)]
struct MSG {
    hwnd: isize,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    pt: POINT,
}

#[repr(C)]
struct RAWINPUTDEVICE {
    us_usage_page: u16,
    us_usage: u16,
    dw_flags: u32,
    hwnd_target: isize,
}

#[repr(C)]
struct RAWINPUTHEADER {
    dw_type: u32,
    dw_size: u32,
    h_device: isize,
    w_param: usize,
}

#[repr(C)]
struct HIDP_CAPS {
    usage: u16,
    usage_page: u16,
    input_report_byte_length: u16,
    output_report_byte_length: u16,
    feature_report_byte_length: u16,
    reserved: [u16; 17],
    number_link_collection_nodes: u16,
    number_input_button_caps: u16,
    number_input_value_caps: u16,
    number_input_data_indices: u16,
    number_output_button_caps: u16,
    number_output_value_caps: u16,
    number_output_data_indices: u16,
    number_feature_button_caps: u16,
    number_feature_value_caps: u16,
    number_feature_data_indices: u16,
}

#[repr(C)]
struct KEYBDINPUT {
    w_vk: u16,
    w_scan: u16,
    dw_flags: u32,
    time: u32,
    dw_extra_info: usize,
}

#[repr(C)]
struct INPUT {
    input_type: u32,
    _pad: u32,
    ki: KEYBDINPUT,
    _union_pad: [u8; 8],
}

#[link(name = "user32")]
extern "system" {
    fn LoadImageW(
        hinst: isize,
        name: *const u16,
        img_type: u32,
        cx: i32,
        cy: i32,
        fu_load: u32,
    ) -> isize;
    fn EnumWindows(lp_enum_func: extern "system" fn(isize, isize) -> i32, lparam: isize) -> i32;
    fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
    fn IsWindowVisible(hwnd: isize) -> i32;
    fn SendMessageW(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> isize;
    fn RegisterClassExW(lpwcx: *const WNDCLASSEXW) -> u16;
    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        window_name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: isize,
        menu: isize,
        instance: isize,
        param: *mut c_void,
    ) -> isize;
    fn DefWindowProcW(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> isize;
    fn RegisterRawInputDevices(
        p_raw_input_devices: *const RAWINPUTDEVICE,
        ui_num_devices: u32,
        cb_size: u32,
    ) -> i32;
    fn GetRawInputData(
        h_raw_input: isize,
        ui_command: u32,
        p_data: *mut c_void,
        pcb_size: *mut u32,
        cb_size_header: u32,
    ) -> u32;
    fn GetRawInputDeviceInfoW(
        h_device: isize,
        ui_command: u32,
        p_data: *mut c_void,
        pcb_size: *mut u32,
    ) -> u32;
    fn GetForegroundWindow() -> isize;
    fn SendInput(c_inputs: u32, p_inputs: *const INPUT, cb_size: i32) -> u32;
    fn MsgWaitForMultipleObjects(
        n_count: u32,
        p_handles: *const isize,
        f_wait_all: i32,
        dw_milliseconds: u32,
        dw_wake_mask: u32,
    ) -> u32;
    fn PeekMessageW(
        lp_msg: *mut MSG,
        hwnd: isize,
        w_msg_filter_min: u32,
        w_msg_filter_max: u32,
        w_remove_msg: u32,
    ) -> i32;
    fn TranslateMessage(lp_msg: *const MSG) -> i32;
    fn DispatchMessageW(lp_msg: *const MSG) -> isize;
    fn DestroyWindow(hwnd: isize) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
    fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> isize;
    fn SetInformationJobObject(
        h_job: isize,
        job_object_information_class: i32,
        lp_job_object_information: *const c_void,
        cb_job_object_information_length: u32,
    ) -> i32;
    fn AssignProcessToJobObject(h_job: isize, h_process: isize) -> i32;
    fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
    fn QueryFullProcessImageNameW(
        h_process: isize,
        dw_flags: u32,
        lp_exe_name: *mut u16,
        lpdw_size: *mut u32,
    ) -> i32;
    fn CloseHandle(h_object: isize) -> i32;
}

struct KillOnCloseJob(isize);

impl KillOnCloseJob {
    fn new() -> Option<Self> {
        unsafe {
            let job = CreateJobObjectW(ptr::null_mut(), ptr::null());
            if job == 0 {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                &info as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                let _ = CloseHandle(job);
                return None;
            }
            Some(Self(job))
        }
    }

    fn assign(&self, child: &Child) {
        unsafe {
            let _ = AssignProcessToJobObject(self.0, child.as_raw_handle() as isize);
        }
    }
}

impl Drop for KillOnCloseJob {
    fn drop(&mut self) {
        if self.0 != 0 {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

#[link(name = "hid")]
extern "system" {
    fn HidP_GetCaps(preparsed_data: *const u8, capabilities: *mut HIDP_CAPS) -> i32;
    fn HidP_GetUsages(
        report_type: i32,
        usage_page: u16,
        link_collection: u16,
        usage_list: *mut u16,
        usage_length: *mut u32,
        preparsed_data: *const u8,
        report: *const u8,
        report_length: u32,
    ) -> i32;
    fn HidP_GetUsageValue(
        report_type: i32,
        usage_page: u16,
        link_collection: u16,
        usage: u16,
        usage_value: *mut u32,
        preparsed_data: *const u8,
        report: *const u8,
        report_length: u32,
    ) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    fn SHGetPropertyStoreForWindow(
        hwnd: isize,
        riid: *const GUID,
        ppv: *mut *mut c_void,
    ) -> i32;
    fn SetCurrentProcessExplicitAppUserModelID(app_id: *const u16) -> i32;
}

#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
    fn CoUninitialize();
}

struct FindCtx {
    target_pid: u32,
    runtime_exe_lower: String,
    found_hwnd: isize,
}

fn process_image_path(pid: u32) -> Option<String> {
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h == 0 {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut len: u32 = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len);
        let _ = CloseHandle(h);
        if ok == 0 || len == 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..len as usize]).to_lowercase())
    }
}

extern "system" fn enum_proc(hwnd: isize, lparam: isize) -> i32 {
    unsafe {
        let ctx = &mut *(lparam as *mut FindCtx);
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        if pid == ctx.target_pid {
            ctx.found_hwnd = hwnd;
            return 0;
        }
        if !ctx.runtime_exe_lower.is_empty() {
            if let Some(img) = process_image_path(pid) {
                if img == ctx.runtime_exe_lower {
                    ctx.found_hwnd = hwnd;
                    return 0;
                }
            }
        }
        1
    }
}

fn to_wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

fn to_wide_str(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn set_prop_str(store: *mut IPropertyStore, key: &PROPERTYKEY, value: &str) {
    let wide = to_wide_str(value);
    let pv = PROPVARIANT {
        vt: VT_LPWSTR,
        reserved1: 0,
        reserved2: 0,
        reserved3: 0,
        pwsz_val: wide.as_ptr(),
        _pad: 0,
    };
    let _ = ((*(*store).lp_vtbl).set_value)(store, key, &pv);
}

fn apply_window_app_id(hwnd: isize, exe_path: &Path) {
    let relaunch_cmd = format!("\"{}\"", exe_path.display());
    let relaunch_icon = format!("{},0", exe_path.display());

    unsafe {
        let mut raw_store: *mut c_void = ptr::null_mut();
        let hr = SHGetPropertyStoreForWindow(hwnd, &IID_IPROPERTYSTORE, &mut raw_store);
        if hr >= 0 && !raw_store.is_null() {
            let store = raw_store as *mut IPropertyStore;
            set_prop_str(store, &PKEY_APP_USER_MODEL_ID, APP_USER_MODEL_ID);
            set_prop_str(store, &PKEY_APP_USER_MODEL_RELAUNCH_COMMAND, &relaunch_cmd);
            set_prop_str(
                store,
                &PKEY_APP_USER_MODEL_RELAUNCH_DISPLAY_NAME_RESOURCE,
                "Flownet",
            );
            set_prop_str(
                store,
                &PKEY_APP_USER_MODEL_RELAUNCH_ICON_RESOURCE,
                &relaunch_icon,
            );
            let _ = ((*(*store).lp_vtbl).commit)(store);
            let _ = ((*(*store).lp_vtbl).release)(store);
        }
    }
}

fn apply_taskbar_identity(child: &mut Child, exe_path: &Path, runtime_exe: &Path, ico_path: &Path) {
    let pid = child.id();
    let runtime_exe_lower = runtime_exe.to_string_lossy().to_lowercase();
    let (big_icon, small_icon) = if ico_path.is_file() {
        let wide = to_wide(ico_path.as_os_str());
        unsafe {
            (
                LoadImageW(0, wide.as_ptr(), IMAGE_ICON, 256, 256, LR_LOADFROMFILE),
                LoadImageW(0, wide.as_ptr(), IMAGE_ICON, 32, 32, LR_LOADFROMFILE),
            )
        }
    } else {
        (0, 0)
    };

    let apply_once = |hwnd: isize| {
        apply_window_app_id(hwnd, exe_path);
        unsafe {
            if big_icon != 0 {
                SendMessageW(hwnd, WM_SETICON, ICON_BIG, big_icon);
            }
            if small_icon != 0 {
                SendMessageW(hwnd, WM_SETICON, ICON_SMALL, small_icon);
            }
        }
    };

    let child_exited = |c: &mut Child| matches!(c.try_wait(), Ok(Some(_)));

    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if child_exited(child) {
            return;
        }
        let mut ctx = FindCtx {
            target_pid: pid,
            runtime_exe_lower: runtime_exe_lower.clone(),
            found_hwnd: 0,
        };
        unsafe {
            EnumWindows(enum_proc, (&mut ctx as *mut FindCtx) as isize);
        }
        if ctx.found_hwnd != 0 {
            apply_once(ctx.found_hwnd);
            // Re-apply after Gecko finishes initial window chrome paint & taskbar init
            thread::sleep(Duration::from_millis(600));
            if child_exited(child) {
                return;
            }
            apply_once(ctx.found_hwnd);
            thread::sleep(Duration::from_millis(1200));
            if child_exited(child) {
                return;
            }
            apply_once(ctx.found_hwnd);
            return;
        }
        thread::sleep(Duration::from_millis(120));
    }
}

fn resolve_profile_dir(exe_dir: &PathBuf) -> PathBuf {
    // Portable mode: if <exe_dir>\profile exists and is writable, use it.
    let portable = exe_dir.join("profile");
    if portable.is_dir() {
        let probe = portable.join(".write_probe");
        if fs::write(&probe, b"ok").is_ok() {
            let _ = fs::remove_file(&probe);
            return portable;
        }
    }
    // Installed mode: store user profile in %APPDATA%\Flownet\profile
    let base = env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| exe_dir.clone());
    let profile = base.join("Flownet").join("profile");
    let _ = fs::create_dir_all(&profile);
    profile
}

struct DevicePreparsed {
    data: Vec<u8>,
    link_collections: u16,
}

struct TouchpadState {
    target_pid: u32,
    preparsed_cache: HashMap<isize, DevicePreparsed>,
    active_contacts: HashMap<u32, (u32, u32)>,
    peak_contacts: usize,
    gesture_start: Option<Instant>,
    last_packet: Option<Instant>,
    moved_too_far: bool,
    last_trigger: Option<Instant>,
}

impl TouchpadState {
    fn new(target_pid: u32) -> Self {
        Self {
            target_pid,
            preparsed_cache: HashMap::new(),
            active_contacts: HashMap::new(),
            peak_contacts: 0,
            gesture_start: None,
            last_packet: None,
            moved_too_far: false,
            last_trigger: None,
        }
    }

    fn reset_gesture(&mut self) {
        self.active_contacts.clear();
        self.peak_contacts = 0;
        self.gesture_start = None;
        self.moved_too_far = false;
    }

    fn trigger_f20_if_foreground(&mut self) {
        let now = Instant::now();
        if let Some(prev) = self.last_trigger {
            if now.duration_since(prev) < Duration::from_millis(320) {
                return;
            }
        }
        unsafe {
            let fg = GetForegroundWindow();
            if fg == 0 {
                return;
            }
            let mut fg_pid: u32 = 0;
            GetWindowThreadProcessId(fg, &mut fg_pid);
            if fg_pid != self.target_pid {
                return;
            }
            let inputs = [
                INPUT {
                    input_type: INPUT_KEYBOARD,
                    _pad: 0,
                    ki: KEYBDINPUT {
                        w_vk: VK_F20,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _union_pad: [0; 8],
                },
                INPUT {
                    input_type: INPUT_KEYBOARD,
                    _pad: 0,
                    ki: KEYBDINPUT {
                        w_vk: VK_F20,
                        w_scan: 0,
                        dw_flags: KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _union_pad: [0; 8],
                },
            ];
            let _ = SendInput(2, inputs.as_ptr(), size_of::<INPUT>() as i32);
        }
        self.last_trigger = Some(now);
    }

    fn handle_raw_input(&mut self, lparam: isize) {
        unsafe {
            let mut size: u32 = 0;
            let hdr_size = size_of::<RAWINPUTHEADER>() as u32;
            if GetRawInputData(lparam, RID_INPUT, ptr::null_mut(), &mut size, hdr_size) != 0
                || size < hdr_size + 8
            {
                return;
            }
            let mut buf = vec![0u8; size as usize];
            if GetRawInputData(
                lparam,
                RID_INPUT,
                buf.as_mut_ptr() as *mut c_void,
                &mut size,
                hdr_size,
            ) == u32::MAX
            {
                return;
            }
            let header = &*(buf.as_ptr() as *const RAWINPUTHEADER);
            if header.dw_type != RIM_TYPEHID {
                return;
            }
            let h_device = header.h_device;

            if !self.preparsed_cache.contains_key(&h_device) {
                let mut pp_size: u32 = 0;
                if GetRawInputDeviceInfoW(h_device, RIDI_PREPARSEDDATA, ptr::null_mut(), &mut pp_size)
                    == 0
                    && pp_size > 0
                {
                    let mut pp_buf = vec![0u8; pp_size as usize];
                    if GetRawInputDeviceInfoW(
                        h_device,
                        RIDI_PREPARSEDDATA,
                        pp_buf.as_mut_ptr() as *mut c_void,
                        &mut pp_size,
                    ) != u32::MAX
                    {
                        let mut caps: HIDP_CAPS = zeroed();
                        if HidP_GetCaps(pp_buf.as_ptr(), &mut caps) == HIDP_STATUS_SUCCESS
                            && caps.usage_page == HID_USAGE_PAGE_DIGITIZER
                            && caps.usage == HID_USAGE_DIGITIZER_TOUCH_PAD
                        {
                            self.preparsed_cache.insert(
                                h_device,
                                DevicePreparsed {
                                    data: pp_buf,
                                    link_collections: caps.number_link_collection_nodes,
                                },
                            );
                        }
                    }
                }
            }

            let Some(dev) = self.preparsed_cache.get(&h_device) else {
                return;
            };
            let preparsed_ptr = dev.data.as_ptr();
            let link_count = dev.link_collections;

            let dw_size_hid = u32::from_ne_bytes([
                buf[hdr_size as usize],
                buf[hdr_size as usize + 1],
                buf[hdr_size as usize + 2],
                buf[hdr_size as usize + 3],
            ]) as usize;
            let dw_count = u32::from_ne_bytes([
                buf[hdr_size as usize + 4],
                buf[hdr_size as usize + 5],
                buf[hdr_size as usize + 6],
                buf[hdr_size as usize + 7],
            ]) as usize;
            let raw_offset = hdr_size as usize + 8;

            if dw_size_hid == 0 || dw_count == 0 {
                return;
            }

            let now = Instant::now();
            if let Some(lp) = self.last_packet {
                if now.duration_since(lp) > Duration::from_millis(600) {
                    self.reset_gesture();
                }
            }
            self.last_packet = Some(now);

            for report_idx in 0..dw_count {
                let start = raw_offset + report_idx * dw_size_hid;
                let end = start + dw_size_hid;
                if end > buf.len() {
                    break;
                }
                let report = &buf[start..end];

                for lc in 1..link_count {
                    let mut contact_id: u32 = 0;
                    let id_status = HidP_GetUsageValue(
                        HIDP_INPUT,
                        HID_USAGE_PAGE_DIGITIZER,
                        lc,
                        HID_USAGE_DIGITIZER_CONTACT_ID,
                        &mut contact_id,
                        preparsed_ptr,
                        report.as_ptr(),
                        report.len() as u32,
                    );
                    if id_status != HIDP_STATUS_SUCCESS {
                        continue;
                    }

                    let mut usages = [0u16; 16];
                    let mut usage_len: u32 = usages.len() as u32;
                    let btn_status = HidP_GetUsages(
                        HIDP_INPUT,
                        HID_USAGE_PAGE_DIGITIZER,
                        lc,
                        usages.as_mut_ptr(),
                        &mut usage_len,
                        preparsed_ptr,
                        report.as_ptr(),
                        report.len() as u32,
                    );
                    let tip_down = btn_status == HIDP_STATUS_SUCCESS
                        && usages[..(usage_len as usize).min(usages.len())]
                            .contains(&HID_USAGE_DIGITIZER_TIP_SWITCH);

                    let mut x: u32 = 0;
                    let mut y: u32 = 0;
                    let has_x = HidP_GetUsageValue(
                        HIDP_INPUT,
                        HID_USAGE_PAGE_GENERIC,
                        lc,
                        HID_USAGE_GENERIC_X,
                        &mut x,
                        preparsed_ptr,
                        report.as_ptr(),
                        report.len() as u32,
                    ) == HIDP_STATUS_SUCCESS;
                    let has_y = HidP_GetUsageValue(
                        HIDP_INPUT,
                        HID_USAGE_PAGE_GENERIC,
                        lc,
                        HID_USAGE_GENERIC_Y,
                        &mut y,
                        preparsed_ptr,
                        report.as_ptr(),
                        report.len() as u32,
                    ) == HIDP_STATUS_SUCCESS;

                    if tip_down {
                        if self.gesture_start.is_none() {
                            self.gesture_start = Some(now);
                        }
                        if let Some(&(sx, sy)) = self.active_contacts.get(&contact_id) {
                            if has_x && has_y {
                                if x.abs_diff(sx) > 320 || y.abs_diff(sy) > 320 {
                                    self.moved_too_far = true;
                                }
                            }
                        } else {
                            self.active_contacts.insert(contact_id, (x, y));
                        }
                        if self.active_contacts.len() > self.peak_contacts {
                            self.peak_contacts = self.active_contacts.len();
                        }
                    } else {
                        self.active_contacts.remove(&contact_id);
                    }
                }

                if self.active_contacts.is_empty() && self.peak_contacts > 0 {
                    let peak = self.peak_contacts;
                    let moved = self.moved_too_far;
                    let elapsed = self
                        .gesture_start
                        .map(|t| now.duration_since(t))
                        .unwrap_or(Duration::from_secs(10));
                    self.reset_gesture();

                    if peak == 4 && !moved && elapsed <= Duration::from_millis(450) {
                        self.trigger_f20_if_foreground();
                    }
                }
            }
        }
    }
}

thread_local! {
    static TOUCHPAD_STATE: RefCell<Option<TouchpadState>> = const { RefCell::new(None) };
}

unsafe extern "system" fn touchpad_wnd_proc(
    hwnd: isize,
    msg: u32,
    wparam: usize,
    lparam: isize,
) -> isize {
    if msg == WM_INPUT {
        TOUCHPAD_STATE.with(|cell| {
            if let Some(state) = cell.borrow_mut().as_mut() {
                state.handle_raw_input(lparam);
            }
        });
        return 0;
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn run_touchpad_watcher(mut child: Child) {
    let pid = child.id();
    TOUCHPAD_STATE.with(|cell| {
        *cell.borrow_mut() = Some(TouchpadState::new(pid));
    });

    let class_name = to_wide_str("FlownetTouchpadWatcher");
    let hwnd = unsafe {
        let hinst = GetModuleHandleW(ptr::null());
        let wc = WNDCLASSEXW {
            cb_size: size_of::<WNDCLASSEXW>() as u32,
            style: 0,
            lpfn_wnd_proc: Some(touchpad_wnd_proc),
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance: hinst,
            h_icon: 0,
            h_cursor: 0,
            hbr_background: 0,
            lpsz_menu_name: ptr::null(),
            lpsz_class_name: class_name.as_ptr(),
            h_icon_sm: 0,
        };
        RegisterClassExW(&wc);
        CreateWindowExW(
            0,
            class_name.as_ptr(),
            class_name.as_ptr(),
            0,
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            0,
            hinst,
            ptr::null_mut(),
        )
    };

    if hwnd == 0 {
        return;
    }

    let rid = RAWINPUTDEVICE {
        us_usage_page: HID_USAGE_PAGE_DIGITIZER,
        us_usage: HID_USAGE_DIGITIZER_TOUCH_PAD,
        dw_flags: RIDEV_INPUTSINK,
        hwnd_target: hwnd,
    };
    let registered = unsafe {
        RegisterRawInputDevices(&rid, 1, size_of::<RAWINPUTDEVICE>() as u32) != 0
    };

    if registered {
        let child_handle = child.as_raw_handle() as isize;
        loop {
            let wait_res =
                unsafe { MsgWaitForMultipleObjects(1, &child_handle, 0, 1000, QS_ALLINPUT) };
            if wait_res == WAIT_OBJECT_0 {
                break;
            }
            unsafe {
                let mut msg: MSG = zeroed();
                while PeekMessageW(&mut msg, 0, 0, 0, PM_REMOVE) != 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
            if let Ok(Some(_)) = child.try_wait() {
                break;
            }
        }
    }

    unsafe {
        let _ = DestroyWindow(hwnd);
    }
}

fn main() {
    let Ok(exe_path) = env::current_exe() else {
        return;
    };
    let Some(exe_dir) = exe_path.parent().map(PathBuf::from) else {
        return;
    };
    let rebranded_exe = exe_dir.join("runtime").join("flownet-browser.exe");
    let legacy_exe = exe_dir.join("runtime").join("firefox.exe");
    let firefox_exe = if rebranded_exe.is_file() {
        rebranded_exe
    } else if legacy_exe.is_file() {
        legacy_exe
    } else {
        return;
    };

    let com_hr = unsafe { CoInitializeEx(ptr::null_mut(), COINIT_APARTMENTTHREADED) };
    unsafe {
        let app_id_wide = to_wide_str(APP_USER_MODEL_ID);
        let _ = SetCurrentProcessExplicitAppUserModelID(app_id_wide.as_ptr());
    }

    let profile_dir = resolve_profile_dir(&exe_dir);

    // Prevent Firefox Troubleshoot Mode dialog after unclean shutdowns
    let prefs_path = profile_dir.join("prefs.js");
    if let Ok(content) = fs::read_to_string(&prefs_path) {
        if content.contains("recent_crashes") {
            let filtered: String = content
                .lines()
                .filter(|line| !line.contains("recent_crashes"))
                .map(|line| format!("{}\n", line))
                .collect();
            let _ = fs::write(&prefs_path, filtered);
        }
    }

    if let Ok(mut child) = Command::new(&firefox_exe)
        .current_dir(&exe_dir)
        .env("MOZ_CRASHREPORTER_DISABLE", "1")
        .args([
            "-wait-for-browser",
            "-no-remote",
            "-profile",
            &profile_dir.to_string_lossy(),
            "-chrome",
            "chrome://flownet/content/canvas.xhtml",
        ])
        .spawn()
    {
        let job = KillOnCloseJob::new();
        if let Some(ref j) = job {
            j.assign(&child);
        }
        let ico_path = exe_dir.join("app.ico");
        apply_taskbar_identity(&mut child, &exe_path, &firefox_exe, &ico_path);
        run_touchpad_watcher(child);
        // Brief grace period for child processes to finish flushing, then drop `job`
        // so Windows immediately reaps any orphaned process from this Flownet tree.
        thread::sleep(Duration::from_millis(300));
        drop(job);
    }

    if com_hr >= 0 {
        unsafe { CoUninitialize() };
    }
}
