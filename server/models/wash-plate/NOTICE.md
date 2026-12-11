The wash intake runs all recognition models on the SOLVE server. The files are loaded locally.

| File | Upstream | SHA-256 |
| --- | --- | --- |
| `detector.onnx` | [Open Image Models YOLOv9 plate detector, 512 px](https://github.com/ankandrew/open-image-models/releases/download/assets/yolo-v9-t-512-license-plates-end2end.onnx) | `746fdd358ec110418775d7c9d8d07910d48b1a21471f92bf4421f6510d6daade` |
| `reader.onnx` | [yolo-svtr-anpr Russian plate reader](https://github.com/bushanka/yolo-svtr-anpr/blob/0642d78c5b4bad83204921aef4b4b6bce4bd2738/app/anpr/models/recognition/weights/svtr.onnx) | `d4ce9d47e79e6387921e753a9357a0c728370da11d983378b5d2cfebf80d6b77` |
| `latin-reader.onnx` | [RapidAI Latin PP-OCRv5 mobile ONNX conversion v3.10.0](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/latin_PP-OCRv5_rec_mobile.onnx) | `b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a` |

`latin-characters.txt` is extracted from the Latin model's embedded character metadata. [RapidAI's model license notice](https://github.com/RapidAI/RapidOCR/blob/main/python/MODEL_LICENSES.md) identifies the registered Latin model as Apache-2.0. The Latin model is based on [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR).

The upstream notices are in `detector.LICENSE`, `reader.LICENSE` and `latin-reader.LICENSE`.
