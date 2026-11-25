import os
import unittest

from server import BASE_DIR, resolve_model_data_path


class ResolveModelDataPathTests(unittest.TestCase):
    def test_allowed_paths(self):
        paths = (
            "/model-data/meta.json",
            "/model-data/stations-meta.json",
            "/model-data/scenario/index.json",
            "/model-data/live/2025-07-15/00.json",
            "/model-data/scenario/heat_advisory_07.json",
        )
        model_root = (BASE_DIR / "temp-data" / "model").resolve()
        for path in paths:
            with self.subTest(path=path):
                resolved = resolve_model_data_path(path)
                self.assertIsNotNone(resolved)
                self.assertEqual(os.path.commonpath((str(model_root), str(resolved))), str(model_root))

    def test_query_string_is_ignored(self):
        self.assertIsNotNone(resolve_model_data_path("/model-data/meta.json?v=1"))

    def test_rejected_paths(self):
        paths = (
            "/model-data/../server.py",
            "/model-data/%2e%2e/server.py",
            "/model-data/%5c..%5cserver.py",
            r"C:\temp-data\model\meta.json",
            "https://example.test/model-data/meta.json",
            "/etc/passwd",
            "//example.test/model-data/meta.json",
            "/model-data/live/2025-07-15/24.json",
            "/model-data/scenario/unknown_advisory_07.json",
            "/model-data/scenario/heat_advisory_09.json",
            "/model-data/scenario/index.json/extra",
        )
        for path in paths:
            with self.subTest(path=path):
                self.assertIsNone(resolve_model_data_path(path))


if __name__ == "__main__":
    unittest.main()
