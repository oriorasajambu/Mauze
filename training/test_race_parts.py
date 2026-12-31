"""Checks the network that holds a row of weights for each part of the search and each size."""

import numpy as np
import pytest

from hunt_env import score
from race_env import FEATURES
from race_parts import PARTS, join
from scorer import to_policy

RNG = np.random.default_rng(0)
SMALL, MEDIUM = RNG.normal(0, 0.5, (2, PARTS, FEATURES)).astype(np.float32)
ECHELON = RNG.normal(0, 0.5, FEATURES).astype(np.float32)
# Inputs 17 and 23: whether the mouse knows a way to the exit, and whether it rules out shorter routes from there
FLAGS = ((0, 0), (1, 1), (1, 0))


@pytest.mark.parametrize("part", range(PARTS))
@pytest.mark.parametrize(("side", "rows"), [(15, SMALL), (31, MEDIUM), (61, None), (121, None)])
def test_joined_network_scores_by_the_row_of_the_part_and_size(side, rows, part):
    weights, sizes = to_policy(join(SMALL, MEDIUM, ECHELON))
    layers = np.empty((len(sizes) - 1, sizes.max()), dtype=np.float32)
    inputs = RNG.uniform(-1, 2, (50, FEATURES)).astype(np.float32)
    inputs[:, 21] = np.log(side / 15) / 2
    inputs[:, 17], inputs[:, 23] = FLAGS[part]
    inputs[:, [19, 20]] = 0.5  # like the three above, the same for all the lookouts of a choice
    scores = np.array([score(each, weights, sizes, layers) for each in inputs])
    expected = inputs @ (ECHELON if rows is None else rows[part])
    # The mouse takes the lowest score, so only the differences have to fit.
    np.testing.assert_allclose(scores - scores[0], expected - expected[0], atol=1e-3)
