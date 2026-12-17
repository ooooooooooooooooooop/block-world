"""One source-map registration for points, rings and all dependent assemblies.

The affine is a coarse placement. Compact C2 residual controls correct observed
outline distortion while the retained boundary constraints bound propagation.
All distances in the kernel are source drawing units, never declared metres.
"""
from pathlib import Path
from hashlib import sha256
import json
import numpy as np
from shapely import transform, segmentize


class SourceRegistration:
    def __init__(self, record, digest):
        self.record = record
        self.digest = digest
        self.affine = np.asarray(record['affine'], dtype=float)
        self.radius = float(record['correction']['radiusSourceUnits'])
        controls = record['correction']['controls']
        self.centers = np.asarray([c['map'] for c in controls], dtype=float)
        self.targets = np.asarray([c['targetWorld'] for c in controls], dtype=float)
        if (self.affine.shape != (3, 2) or self.centers.shape != self.targets.shape
                or self.centers.ndim != 2 or self.centers.shape[1] != 2
                or len(self.centers) < 1 or not np.isfinite(self.radius) or self.radius <= 0
                or not all(np.isfinite(a).all() for a in [self.affine, self.centers, self.targets])
                or not np.isfinite(record['maxSourceSegmentUnits']) or record['maxSourceSegmentUnits'] <= 0
                or np.linalg.det(self.affine[:2]) <= 0
                or len(np.unique(self.centers, axis=0)) != len(self.centers)
                or record['correction']['kernel'] != 'wendland-c2'):
            raise ValueError('Invalid source registration')
        matrix = self._kernel(np.linalg.norm(self.centers[:, None] - self.centers[None, :], axis=2))
        if np.linalg.cond(matrix) > 1e10:
            raise ValueError('Ill-conditioned source registration controls')
        residuals = self.targets - self.baseline(self.centers)
        self.weights = np.linalg.solve(matrix, residuals)

    def _kernel(self, distance):
        q = distance / self.radius
        return np.maximum(0, 1 - q) ** 4 * (4 * q + 1)

    def baseline(self, coordinates):
        p = np.atleast_2d(np.asarray(coordinates, dtype=float))
        return np.c_[p, np.ones(len(p))] @ self.affine

    def points(self, coordinates):
        p = np.atleast_2d(np.asarray(coordinates, dtype=float))
        if p.ndim != 2 or p.shape[1] != 2 or not np.isfinite(p).all():
            raise ValueError('Registration expects finite source XY pairs')
        return self.baseline(p) + self._kernel(np.linalg.norm(p[:, None] - self.centers[None, :], axis=2)) @ self.weights

    def point(self, coordinates):
        return self.points([coordinates])[0].tolist()

    def geometry(self, geometry):
        # A nonlinear point field must also curve long drawing edges. Bound the
        # segment size before transformation so rings and source nodes agree.
        # Coincident but differently named source nodes are a legitimate contact.
        dense = geometry if geometry.is_empty or geometry.length == 0 else segmentize(geometry, self.record['maxSourceSegmentUnits'])
        return transform(dense, self.points)

    def assert_version(self, version):
        if version not in self.record['source']['versions']:
            raise ValueError('Unreviewed source coordinate-frame version: ' + str(version))

    def assert_source(self, project, building, version):
        source = self.record['source']
        if str(source['projectId']) != str(project) or str(source['buildingId']) != str(building):
            raise ValueError('Registration belongs to another source building')
        self.assert_version(version)

    def report(self):
        anchors = []
        for a in self.record['anchors']:
            p = self.point(a['map'])
            anchors.append(dict(a, predicted=p, residualMetres=float(np.linalg.norm(np.asarray(p) - a['world']))))
        holdouts = []
        for a in self.record['holdouts']:
            p = self.point(a['map'])
            holdouts.append(dict(a, predicted=p, residualMetres=float(np.linalg.norm(np.asarray(p) - a['world']))))
        return dict(id=self.record['id'], method='affine-compact-rbf', sha256=self.digest,
                    implementationSha256=sha256(Path(__file__).read_bytes()).hexdigest(),
                    affine=self.affine.tolist(), anchors=anchors, holdouts=holdouts,
                    rmsMetres=float(np.sqrt(np.mean([a['residualMetres'] ** 2 for a in anchors]))),
                    radiusSourceUnits=self.radius, reportedRatio=self.record['source'].get('reportedRatio'), ratioUnitsDeclared=self.record['source'].get('ratioUnitsDeclared',False),
                    dimensionsEstimated=True, positionAccuracyProven=False,
                    basis=self.record['basis'])


def load_registration(path):
    raw = Path(path).read_bytes()
    return SourceRegistration(json.loads(raw), sha256(raw).hexdigest())
