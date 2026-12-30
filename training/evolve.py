"""A search for good weights by trying: CMA-ES, as in N. Hansen's tutorial (https://arxiv.org/abs/1604.00772).

Each generation tries weights around the best guess so far. The guess moves towards those that did well, and the spread
follows the directions that paid off. It only needs to know how good some weights are, so it can go by whole games.
"""

from __future__ import annotations

import numpy as np


class Evolution:
    """Call `ask` for the weights to try and `tell` how costly each was, over and over. `mean` is the best guess."""

    def __init__(self, start: np.ndarray, spread: float, rng: np.random.Generator, population: int | None = None):
        n = len(start)
        self.mean = start.astype(np.float64)
        self.spread = spread
        self.rng = rng
        self.population = population or 4 + int(3 * np.log(n)) + 2
        parents = self.population // 2
        shares = np.log(parents + 0.5) - np.log(np.arange(1, parents + 1))
        self.shares = shares / shares.sum()
        mass = 1 / (self.shares**2).sum()
        self.mass = mass

        self.step_memory = (mass + 2) / (n + mass + 5)
        self.damping = 1 + 2 * max(0.0, np.sqrt((mass - 1) / (n + 1)) - 1) + self.step_memory
        self.shape_memory = (4 + mass / n) / (n + 4 + 2 * mass / n)
        self.from_path = 2 / ((n + 1.3) ** 2 + mass)
        self.from_parents = min(1 - self.from_path, 2 * (mass - 2 + 1 / mass) / ((n + 2) ** 2 + mass))
        self.usual_length = np.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n**2))

        self.covariance = np.eye(n)
        self.step_path, self.shape_path = np.zeros(n), np.zeros(n)
        self.generation = 0

    def ask(self) -> np.ndarray:
        variances, self.axes = np.linalg.eigh(self.covariance)
        self.deviations = np.sqrt(np.maximum(variances, 1e-12))
        random = self.rng.standard_normal((self.population, len(self.mean)))
        self.steps = random * self.deviations @ self.axes.T
        return self.mean + self.spread * self.steps

    def tell(self, costs: np.ndarray) -> None:
        self.generation += 1
        parents = self.steps[np.argsort(costs)[: len(self.shares)]]
        step = self.shares @ parents
        self.mean = self.mean + self.spread * step

        memory = self.step_memory
        evened = self.axes @ (self.axes.T @ step / self.deviations)
        self.step_path = (1 - memory) * self.step_path + np.sqrt(memory * (2 - memory) * self.mass) * evened
        length = np.linalg.norm(self.step_path)
        settled = np.sqrt(1 - (1 - memory) ** (2 * self.generation))
        is_steady = length / settled < (1.4 + 2 / (len(step) + 1)) * self.usual_length

        memory = self.shape_memory
        self.shape_path = (1 - memory) * self.shape_path
        if is_steady:
            self.shape_path += np.sqrt(memory * (2 - memory) * self.mass) * step
        self.covariance = (
            (1 - self.from_path - self.from_parents) * self.covariance
            + self.from_path * np.outer(self.shape_path, self.shape_path)
            + self.from_parents * (parents.T * self.shares) @ parents
        )
        self.spread *= np.exp(self.step_memory / self.damping * (length / self.usual_length - 1))
