"""Put the published Tunisian Derja weights into the published Whisper small ONNX graph.

The Derja model (TheBiggyBang/whisper-small-tunisian-derja, Apache-2.0) is a fine-tune of
openai/whisper-small, so both have the same tensors. Every weight in the ONNX export of
Whisper small is located by comparing it with the original weights, then replaced by the
Derja weight of the same name. Nothing is trained, pruned or quantised.

The script refuses to write a model unless every changed weight found its place.

    <venv>/python scripts/convert_derja.py <base.safetensors> <derja.safetensors> <onnx folder> <output folder>
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper

GRAPHS = ["encoder_model.onnx", "decoder_model_merged.onnx"]
DTYPES = {"F32": np.float32, "F16": np.float16, "I64": np.int64}


def read_safetensors(path):
    """The format is an 8-byte length, a JSON index, then raw little-endian tensors."""
    data = np.memmap(path, dtype=np.uint8, mode="r")
    size = int.from_bytes(data[:8].tobytes(), "little")
    index = json.loads(data[8:8 + size].tobytes())
    index.pop("__metadata__", None)
    out = {}
    for name, item in index.items():
        start, end = (8 + size + o for o in item["data_offsets"])
        array = np.frombuffer(data[start:end], dtype=DTYPES[item["dtype"]]).reshape(item["shape"])
        out[name] = array.astype(np.float32) if item["dtype"] == "F16" else array
    return out


def key(array):
    return array.shape, hashlib.sha1(np.ascontiguousarray(array, dtype=np.float32).tobytes()).hexdigest()


def graphs(graph):
    """A graph and every graph nested in its If and Loop nodes."""
    yield graph
    for node in graph.node:
        for attribute in node.attribute:
            if attribute.type == onnx.AttributeProto.GRAPH:
                yield from graphs(attribute.g)


def main(base_path, derja_path, source, target):
    base, derja = read_safetensors(base_path), read_safetensors(derja_path)
    names = [n for n in base if base[n].dtype == np.float32 and n in derja and base[n].shape == derja[n].shape]
    lookup = {}
    for name in names:
        lookup.setdefault(key(base[name]), (name, False))
        if base[name].ndim == 2:
            lookup.setdefault(key(base[name].T), (name, True))
    changed = {n for n in names if not np.array_equal(base[n], derja[n])}
    placed = set()
    source, target = Path(source), Path(target)
    target.mkdir(parents=True, exist_ok=True)
    for filename in GRAPHS:
        model = onnx.load(source / filename)
        replaced = 0
        for graph in graphs(model.graph):
            tensors = list(graph.initializer)
            tensors += [a.t for node in graph.node if node.op_type == "Constant" for a in node.attribute
                        if a.name == "value"]
            for tensor in tensors:
                if tensor.data_type != onnx.TensorProto.FLOAT or int(np.prod(tensor.dims)) < 64:
                    continue
                found = lookup.get(key(numpy_helper.to_array(tensor)))
                if found is None:
                    continue
                name, transposed = found
                value = derja[name].T if transposed else derja[name]
                tensor.CopyFrom(numpy_helper.from_array(np.ascontiguousarray(value, dtype=np.float32), tensor.name))
                placed.add(name)
                replaced += 1
        onnx.save(model, target / filename)
        print(f"  {filename}: {replaced} weights replaced", flush=True)
    # The tied output projection is stored once.
    missing = sorted(changed - placed - {"proj_out.weight"})
    print(f"  {len(changed)} weights differ from Whisper small; {len(changed) - len(missing)} placed")
    if missing:
        shutil.rmtree(target)
        sys.exit("Not converted: no place found for " + ", ".join(missing[:8]))


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    main(*sys.argv[1:])
