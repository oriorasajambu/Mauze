import numpy as np
import pytest
import torch

from mauze_env import HEADER_DIM, LAYERS, encode, make_maze, obs_dim
from network import SymmetricPolicy
from rollout import collect
from train import to_arrays, to_observations


@pytest.mark.parametrize("window", [9, 11, 15])
def test_a_wider_window_shows_the_same_middle(window):
    maze = make_maze("wider", 31)
    visits = np.random.default_rng(0).integers(0, 7, maze.walls.shape[0])
    narrow, wide = np.empty(obs_dim(7), np.float32), np.empty(obs_dim(window), np.float32)
    edge = (window - 7) // 2
    for cell in (0, 30, 480, 960):  # corners and the middle
        encode(maze.walls, 31, cell, -1, maze.exit, visits, narrow)
        encode(maze.walls, 31, cell, -1, maze.exit, visits, wide)
        middle = wide[HEADER_DIM:].reshape(LAYERS, window, window)[:, edge:-edge, edge:-edge]
        np.testing.assert_array_equal(narrow[:HEADER_DIM], wide[:HEADER_DIM])
        np.testing.assert_array_equal(narrow[HEADER_DIM:], middle.ravel())


@pytest.mark.parametrize("window", [7, 11])
def test_stored_observations_come_back_exactly(window):
    torch.manual_seed(0)
    network = SymmetricPolicy((4, 2), window)
    maze = next(m for m in (make_maze(f"stored-{i}", 15) for i in range(50)) if bin(m.walls[m.start]).count("1") < 3)
    one = lambda value: np.array([value])
    header, stored, *_, counts, _ = collect(
        maze.walls[None], 15, one(maze.start), one(maze.exit), to_arrays(network), 0.0, 1.0, 200, 1
    )
    observations = to_observations(torch.from_numpy(header[0, : counts[0]]), torch.from_numpy(stored[0, : counts[0]]))

    first = np.empty(obs_dim(window), np.float32)
    visits = np.zeros(225, np.int64)
    visits[maze.start] = 1
    encode(maze.walls, 15, maze.start, -1, maze.exit, visits, first)
    np.testing.assert_array_equal(observations[0].numpy(), first)
    seen = observations[:, -window * window :].unique().tolist()
    assert set(seen) <= {0.0, 0.25, 0.5, 0.75, 1.0} and len(seen) > 2
