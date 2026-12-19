SONY_VID = 0x054C
BUS_USB = 0x0003
BUS_BLUETOOTH = 0x0005

SUPPORTED_PIDS = {
    0x05C4: ("DualShock 4 v1 (CUH-ZCT1x)", "ds4", "v1", "0xA3"),
    0x09CC: ("DualShock 4 v2 (CUH-ZCT2x)", "ds4", "v2", "0xA3"),
    0x0BA0: ("DualShock 4 Wireless Adaptor", "ds4", "v2", "0xA3"),
    0x0CE6: ("DualSense (PS5)", "ds5", "standard", "0x20"),
    0x0DF2: ("DualSense Edge (PS5)", "ds5", "edge", "0x20"),
}

# Match controller-3d.js player LED patterns: 0=[], 1=[2], 2=[1,3], 3=[0,2,4], 4=[0,1,3,4]
DS5_PLAYER_LED_MASKS = {0: 0x00, 1: 0x04, 2: 0x0A, 3: 0x15, 4: 0x1B}

# Linux hidraw ioctl encoding (<linux/hidraw.h>)
_IOC_WRITE = 1
_IOC_READ = 2

def _ioc(direction: int, ioc_type: str, nr: int, size: int) -> int:
    return (direction << 30) | (ord(ioc_type) << 8) | nr | (size << 16)

def hidiocgfeature(length: int) -> int:
    return _ioc(_IOC_WRITE | _IOC_READ, "H", 0x07, length)

def hidiocsfeature(length: int) -> int:
    return _ioc(_IOC_WRITE | _IOC_READ, "H", 0x06, length)
