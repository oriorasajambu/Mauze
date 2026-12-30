"""Checks the search for good weights on a problem with a known answer."""

import numpy as np

from evolve import Evolution


def test_finds_the_lowest_point_of_a_long_narrow_valley():
    rng = np.random.default_rng(0)
    lowest = rng.normal(size=10)
    narrow = 10.0 ** np.linspace(0, 2, 10)
    evolution = Evolution(np.zeros(10), 0.3, rng)
    for _ in range(300):
        evolution.tell(np.array([(narrow * (weights - lowest) ** 2).sum() for weights in evolution.ask()]))
    np.testing.assert_allclose(evolution.mean, lowest, atol=1e-6)
