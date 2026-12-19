from pathlib import Path
import webview

index = Path(__file__).resolve().parent / "frontend" / "index.html"

window = webview.create_window(
    title="ds4deck",
    url=str(index),
    width=1200,
    height=760,
    min_size=(960, 620),
    background_color="#111417",
)

webview.start(gui="gtk", http_server=True, debug=True)
