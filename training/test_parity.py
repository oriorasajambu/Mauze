"""Checks that the Python engine matches the TypeScript one. Run `pytest training` from the repo root."""

import base64
import json
from pathlib import Path

import numpy as np
import pytest

from mauze_env import CONTRACTS, encode, make_maze, obs_dim

CASES = json.loads((Path(__file__).parent / "fixtures" / "parity.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("window", CONTRACTS)
@pytest.mark.parametrize("case", CASES, ids=lambda case: f"{case['width']}x{case['width']}")
def test_same_maze_and_observations(case, window):
    maze = make_maze(case["seed"], case["width"])
    assert base64.b64encode(maze.walls.tobytes()).decode() == case["wallsBase64"]
    assert (maze.start, maze.exit, maze.shortest) == (case["start"], case["exit"], case["shortestPathLength"])

    recorded = {o["step"]: o["values"] for o in case["observations"] if o["contract"] == CONTRACTS[window]}
    assert recorded
    visits = np.zeros(maze.walls.shape[0], dtype=np.int64)
    out = np.empty(obs_dim(window), dtype=np.float32)
    for step, cell in enumerate(case["walk"]):
        visits[cell] += 1
        if step in recorded:
            previous = case["walk"][step - 1] if step else -1
            encode(maze.walls, maze.width, cell, previous, maze.exit, visits, out)
            np.testing.assert_allclose(out, np.array(recorded[step], dtype=np.float32), rtol=1e-6, atol=1e-7)
