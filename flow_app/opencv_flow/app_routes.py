from .flow.routes import general as flow_general_router
from .flow.routes import library as flow_library_router
from .flow.routes import router as flow_router
from .samples import router as samples_router
from .table.routes import router as table_router

def include(app):
    for router in (
        table_router,
        flow_router,
        flow_general_router,
        flow_library_router,
        samples_router,
    ):
        app.include_router(router)
