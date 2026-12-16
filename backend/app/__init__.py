import os

# The PostGIS installer sets these machine-wide, pointing at its own (older) data files.
# rasterio and fiona bring matching copies and fail if sent to the others.
for _name in ("PROJ_LIB", "PROJ_DATA", "GDAL_DATA", "GDAL_DRIVER_PATH"):
    os.environ.pop(_name, None)
