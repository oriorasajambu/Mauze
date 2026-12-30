"""The network that scores one thing after the other, for the mice that search first (`hunt.py` and `race.py`).

It adds to the score of a simple rule, its base. The saved file holds one plain network: `merge` builds the base into it.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import torch
from safetensors.numpy import load_file, save_file
from torch import nn


def new_network(features: int, hidden: tuple[int, ...]) -> nn.Sequential:
    layers: list[nn.Module] = []
    for inputs, outputs in zip((features, *hidden), (*hidden, 1)):
        layers += [nn.Linear(inputs, outputs), nn.ReLU()]
    network = nn.Sequential(*layers[:-1])
    nn.init.zeros_(network[-1].weight)
    nn.init.zeros_(network[-1].bias)
    return network


def merge(network: nn.Sequential, base: np.ndarray, lift: float = 0) -> list[tuple[np.ndarray, np.ndarray]]:
    """The layers of one network whose score is the base plus `network`'s. `base` has a weight for each feature.

    One extra unit per hidden layer carries the base through the ReLUs unchanged. They would cut off what is negative, so
    a base that can be needs a `lift` above that, which the last layer takes off again.
    """
    merged = []
    linear = [layer for layer in network if isinstance(layer, nn.Linear)]
    for i, layer in enumerate(linear):
        weight, bias = (tensor.detach().numpy().astype(np.float32) for tensor in (layer.weight, layer.bias))
        is_first, is_last = i == 0, i == len(linear) - 1
        rows, columns = weight.shape
        wider = np.zeros((rows + (not is_last), columns + (not is_first)), dtype=np.float32)
        wider[:rows, :columns] = weight
        carry = 0 if is_last else rows
        if is_first:
            wider[carry] = base
        else:
            wider[carry, columns] = 1
        merged.append((wider, bias - np.float32(lift) if is_last else np.append(bias, np.float32(lift if is_first else 0))))
    return merged


def to_policy(layers) -> tuple[np.ndarray, np.ndarray]:
    """The layers as the two arrays that `hunt_env.score` reads"""
    sizes = [layers[0][0].shape[1], *(len(bias) for _, bias in layers)]
    flat = [part for weight, bias in layers for part in (weight.T.ravel(), bias)]
    return np.concatenate(flat).astype(np.float32), np.array(sizes)


def save_layers(layers, path: Path, contract: str, codename: str = "trial") -> None:
    tensors = {}
    for i, (weight, bias) in enumerate(layers):
        tensors[f"net.{i * 2}.weight"], tensors[f"net.{i * 2}.bias"] = weight, bias
    save_file(tensors, path, metadata={"contract": contract, "activation": "relu", "codename": codename})


def load_layers(path: Path):
    tensors = load_file(path)
    names = sorted((name for name in tensors if name.endswith(".weight")), key=lambda name: int(name.split(".")[1]))
    return [(tensors[name], tensors[name.replace("weight", "bias")]) for name in names]


def fit(network: nn.Sequential, base, features, costs, epochs: int, temperature: float, rate: float) -> dict:
    """Lower the expected extra steps of a mouse that follows the scores only loosely.

    What a choice cost says little by itself, because it hangs on walls the mouse could not know. At a low `temperature`
    or with more `epochs` the network learns those accidents by heart and plays worse.
    """
    features, costs, base = torch.from_numpy(features), torch.from_numpy(costs), torch.from_numpy(base)
    is_tried = ~torch.isnan(costs)
    cheapest = torch.where(is_tried, costs, torch.inf).min(dim=1, keepdim=True).values
    extra = torch.where(is_tried, costs - cheapest, 0.0)
    held_out = len(features) // 20
    order = torch.randperm(len(features))
    validation, train = order[:held_out], order[held_out:]

    def scores(rows):
        batch = features[rows]
        return torch.where(is_tried[rows], batch @ base + network(batch).squeeze(-1), torch.inf)

    batch_size = 1024
    steps = epochs * (len(train) // batch_size)
    optimizer = torch.optim.AdamW(network.parameters(), rate, weight_decay=1e-4)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, rate, total_steps=steps)
    for _ in range(epochs):
        shuffled = train[torch.randperm(len(train))]
        for i in range(len(train) // batch_size):
            rows = shuffled[i * batch_size : (i + 1) * batch_size]
            chance = torch.softmax(-scores(rows) / temperature, dim=1)
            loss = (chance * extra[rows]).sum(dim=1).mean()
            optimizer.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(network.parameters(), 1.0)
            optimizer.step()
            schedule.step()
    with torch.no_grad():
        rows = validation
        taken = extra[rows].gather(1, scores(rows).argmin(dim=1, keepdim=True)).mean()
        return {"before": extra[rows, 0].mean().item(), "after": taken.item()}
