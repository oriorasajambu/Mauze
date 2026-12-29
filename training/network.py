"""The policy network, built so that it treats every direction alike.

Turning or mirroring a maze should turn or mirror the mouse's choices and change nothing else. Rather
than hope the network learns that eight times over, its weights are tied: every hidden feature exists
in all eight orientations of a square, made from one shared set of weights. `dense()` writes the tied
weights out as ordinary matrices, so the exported file is a plain MLP that needs nothing special in the
browser.
"""

from __future__ import annotations

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

from mauze_env import ACTION_DIM, DX, DY, HEADER_DIM, WINDOW, obs_dim, window_radius

# The eight symmetries of a square, as matrices acting on (dx, dy).
_TURN = np.array([[0, -1], [1, 0]])
_MIRROR = np.array([[-1, 0], [0, 1]])
SYMMETRIES = [np.linalg.matrix_power(_TURN, k) @ m for m in (np.eye(2, dtype=int), _MIRROR) for k in range(4)]
ORDER = len(SYMMETRIES)

_STEPS = list(zip(DX.tolist(), DY.tolist()))


def _find(matrix: np.ndarray) -> int:
    return next(i for i, s in enumerate(SYMMETRIES) if np.array_equal(s, matrix))


def turn_direction(symmetry: np.ndarray, d: int) -> int:
    return _STEPS.index(tuple(int(v) for v in symmetry @ _STEPS[d]))


def observation_map(symmetry: np.ndarray, window: int = WINDOW) -> tuple[np.ndarray, np.ndarray]:
    """Index and sign arrays with `turned_obs = sign * obs[index]`."""
    radius, cells = window // 2, window * window
    index = np.arange(obs_dim(window))
    sign = np.ones(obs_dim(window), dtype=np.float32)
    for d in range(4):
        index[turn_direction(symmetry, d)] = d
        index[8 + turn_direction(symmetry, d)] = 8 + d
    for base in (4, 6):  # exit vector and exit bearing
        for row in range(2):
            column = int(np.flatnonzero(symmetry[row])[0])
            index[base + row] = base + column
            sign[base + row] = symmetry[row, column]
    for oy in range(-radius, radius + 1):
        for ox in range(-radius, radius + 1):
            tx, ty = symmetry @ (ox, oy)
            old = HEADER_DIM + (oy + radius) * window + ox + radius
            new = HEADER_DIM + (ty + radius) * window + tx + radius
            for d in range(4):
                index[new + turn_direction(symmetry, d) * cells] = old + d * cells
            index[new + 4 * cells] = old + 4 * cells
    return index, sign


class SymmetricPolicy(nn.Module):
    """ReLU MLP inputs -> 8 * features[0] -> 8 * features[1] -> 4 with tied weights."""

    def __init__(self, features: tuple[int, int], window: int = WINDOW):
        super().__init__()
        first, second = features
        self.window = window
        self.sizes = (obs_dim(window), ORDER * first, ORDER * second, ACTION_DIM)
        self.input = nn.Linear(obs_dim(window), first)
        self.hidden = nn.Linear(ORDER * first, second)
        self.output = nn.Parameter(torch.randn(second, ACTION_DIM) / np.sqrt(ORDER * second))

        maps = [observation_map(s, window) for s in SYMMETRIES]
        inverses = [_find(np.linalg.inv(s).round().astype(int)) for s in SYMMETRIES]
        # relative[h, g] is the symmetry that takes orientation h to orientation g.
        relative = [[_find(SYMMETRIES[inverses[h]] @ SYMMETRIES[g]) for g in range(ORDER)] for h in range(ORDER)]
        action = [[turn_direction(SYMMETRIES[inverses[h]], d) for d in range(ACTION_DIM)] for h in range(ORDER)]
        self.register_buffer("obs_index", torch.tensor(np.stack([index for index, _ in maps])), persistent=False)
        self.register_buffer("obs_sign", torch.tensor(np.stack([sign for _, sign in maps])), persistent=False)
        self.register_buffer("relative", torch.tensor(relative), persistent=False)
        self.register_buffer("action", torch.tensor(action), persistent=False)

    def dense(self) -> list[tuple[torch.Tensor, torch.Tensor]]:
        """(weight, bias) per layer, shaped like `nn.Linear`."""
        inputs, first, second, outputs = self.sizes
        w0 = (self.input.weight[:, self.obs_index] * self.obs_sign).reshape(first, inputs)
        shared = self.hidden.weight.reshape(second // ORDER, first // ORDER, ORDER)
        w1 = shared[:, :, self.relative].permute(0, 2, 1, 3).reshape(second, first)
        w2 = self.output[:, self.action].reshape(second, outputs).T
        return [
            (w0, self.input.bias.repeat_interleave(ORDER)),
            (w1, self.hidden.bias.repeat_interleave(ORDER)),
            (w2, torch.zeros(outputs)),
        ]

    @classmethod
    def from_dense(cls, layers: list[tuple[torch.Tensor, torch.Tensor]]) -> SymmetricPolicy:
        """Rebuild the shared weights from an exported file. The first of every eight units holds them as they are."""
        (w0, b0), (w1, b1), (w2, _) = layers
        first, second = w0.shape[0] // ORDER, w1.shape[0] // ORDER
        network = cls((first, second), window=2 * window_radius(w0.shape[1]) + 1)
        with torch.no_grad():
            network.input.weight.copy_(w0[::ORDER])
            network.input.bias.copy_(b0[::ORDER])
            network.hidden.weight.copy_(w1[::ORDER])
            network.hidden.bias.copy_(b1[::ORDER])
            network.output.copy_(w2.T[::ORDER])
        for (weight, bias), (tied_weight, tied_bias) in zip(layers, network.dense()):
            if not (torch.allclose(weight, tied_weight, atol=1e-4) and torch.allclose(bias, tied_bias, atol=1e-4)):
                raise ValueError("The weights of this model are not tied over the symmetries of a square.")
        return network

    def keep(self, first: torch.Tensor, second: torch.Tensor) -> SymmetricPolicy:
        """A copy with only some of the shared features of each hidden layer, chosen by two masks."""
        network = SymmetricPolicy((int(first.sum()), int(second.sum())), self.window)
        with torch.no_grad():
            network.input.weight.copy_(self.input.weight[first])
            network.input.bias.copy_(self.input.bias[first])
            network.hidden.weight.copy_(self.hidden.weight[second][:, first.repeat_interleave(ORDER)])
            network.hidden.bias.copy_(self.hidden.bias[second])
            network.output.copy_(self.output[second])
        return network

    def forward(self, obs: torch.Tensor) -> torch.Tensor:
        (w0, b0), (w1, b1), (w2, b2) = self.dense()
        return F.linear(F.relu(F.linear(F.relu(F.linear(obs, w0, b0)), w1, b1)), w2, b2)
