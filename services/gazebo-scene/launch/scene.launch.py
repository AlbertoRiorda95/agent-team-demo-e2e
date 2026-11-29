"""The gazebo-scene launch file (docs/design/gazebo-scene.md > User flows).

Starts Gazebo Harmonic with worlds/scene.sdf (ground plane, ENU axes), the
filter node (trajectories in, /gazebo_scene/path out) and the marker node
(draws the latest path in Gazebo, replacing the previous one).

    ros2 launch gazebo_scene scene.launch.py [keep_every_n:=10]

keep_every_n defaults to GAZEBO_SCENE_KEEP_EVERY_N, else 10; it must be an
integer >= 1, or the filter node refuses to start and the launch fails
(exit code 1).
Without DISPLAY the launch fails at once with a message naming it.
"""

import os

from ament_index_python.packages import get_package_share_directory
from launch import LaunchContext, LaunchDescription
from launch.actions import (
    DeclareLaunchArgument,
    IncludeLaunchDescription,
    LogInfo,
    Shutdown,
)
from launch.events.process import ProcessExited
from launch.launch_description_sources import PythonLaunchDescriptionSource
from launch.substitutions import EnvironmentVariable, LaunchConfiguration
from launch_ros.actions import Node


def _stop_on_exit(event: ProcessExited, _context: LaunchContext):
    """Stops the launch when a node exits; with an error, the launch fails too."""
    if event.returncode != 0:
        raise RuntimeError(
            f"{event.action.name} exited with code {event.returncode}: see its log above"
        )
    return [Shutdown(reason=f"{event.action.name} stopped")]


def generate_launch_description() -> LaunchDescription:
    if not os.environ.get("DISPLAY"):
        raise RuntimeError(
            "DISPLAY is not set: Gazebo's window needs the host display "
            "(set DISPLAY and share the X socket with the container)"
        )

    share = get_package_share_directory("gazebo_scene")
    world = os.path.join(share, "worlds", "scene.sdf")
    keep_every_n = LaunchConfiguration("keep_every_n")

    gazebo = IncludeLaunchDescription(
        PythonLaunchDescriptionSource(
            os.path.join(
                get_package_share_directory("ros_gz_sim"),
                "launch",
                "gz_sim.launch.py",
            )
        ),
        # -r: run at once (nothing moves, there is no physics)
        launch_arguments={"gz_args": f"-r {world}", "on_exit_shutdown": "true"}.items(),
    )

    # The value goes through YAML, so "10" is an integer and "2.5" or "ten"
    # reach the node as a double or a string, which it refuses.
    filter_node = Node(
        package="gazebo_scene",
        executable="gazebo_scene_filter_node",
        name="gazebo_scene_filter",
        output="screen",
        parameters=[{"keep_every_n": keep_every_n}],
        on_exit=_stop_on_exit,
    )
    marker_node = Node(
        package="gazebo_scene",
        executable="gazebo_scene_marker_node",
        name="gazebo_scene_marker",
        output="screen",
        on_exit=_stop_on_exit,
    )

    return LaunchDescription(
        [
            DeclareLaunchArgument(
                "keep_every_n",
                default_value=EnvironmentVariable(
                    "GAZEBO_SCENE_KEEP_EVERY_N", default_value="10"
                ),
                description="Keep one trajectory sample every N, and the last one (integer >= 1)",
            ),
            LogInfo(msg=["gazebo-scene: keep_every_n ", keep_every_n, ", world ", world]),
            gazebo,
            filter_node,
            marker_node,
        ]
    )
