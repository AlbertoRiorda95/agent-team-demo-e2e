cmake_minimum_required(VERSION 3.22)
project(gazebo_scene LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(GAZEBO_SCENE_WARNINGS -Wall -Wextra -Wpedantic -Werror)

find_package(ament_cmake REQUIRED)
find_package(rclcpp REQUIRED)
find_package(builtin_interfaces REQUIRED)
find_package(geometry_msgs REQUIRED)
find_package(nav_msgs REQUIRED)
find_package(ros2_publisher_msgs REQUIRED)
# Gazebo Harmonic's transport and messages, from the ROS vendor packages: the
# marker node only, no simulator at build time
find_package(gz_msgs_vendor REQUIRED)
find_package(gz-msgs REQUIRED)
find_package(gz_transport_vendor REQUIRED)
find_package(gz-transport REQUIRED)

# The filter (pure functions) and its node: what the tests exercise.
add_library(${PROJECT_NAME}_filter
  src/filter.cpp
  src/filter_node.cpp
)
target_compile_options(${PROJECT_NAME}_filter PRIVATE ${GAZEBO_SCENE_WARNINGS})
target_include_directories(${PROJECT_NAME}_filter PUBLIC
  $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
  $<INSTALL_INTERFACE:include>
)
target_link_libraries(${PROJECT_NAME}_filter PUBLIC
  rclcpp::rclcpp
  ${builtin_interfaces_TARGETS}
  ${geometry_msgs_TARGETS}
  ${nav_msgs_TARGETS}
  ${ros2_publisher_msgs_TARGETS}
)

# The path as a Gazebo marker.
add_library(${PROJECT_NAME}_marker src/path_marker.cpp)
target_compile_options(${PROJECT_NAME}_marker PRIVATE ${GAZEBO_SCENE_WARNINGS})
target_link_libraries(${PROJECT_NAME}_marker PUBLIC
  ${PROJECT_NAME}_filter
  gz-msgs::core
  gz-transport::core
)

add_executable(${PROJECT_NAME}_filter_node src/filter_main.cpp)
target_link_libraries(${PROJECT_NAME}_filter_node PRIVATE ${PROJECT_NAME}_filter)
target_compile_options(${PROJECT_NAME}_filter_node PRIVATE ${GAZEBO_SCENE_WARNINGS})

add_executable(${PROJECT_NAME}_marker_node src/marker_main.cpp)
target_link_libraries(${PROJECT_NAME}_marker_node PRIVATE ${PROJECT_NAME}_marker)
target_compile_options(${PROJECT_NAME}_marker_node PRIVATE ${GAZEBO_SCENE_WARNINGS})

install(TARGETS ${PROJECT_NAME}_filter ${PROJECT_NAME}_marker
  ARCHIVE DESTINATION lib
  LIBRARY DESTINATION lib
  RUNTIME DESTINATION bin
)
install(TARGETS ${PROJECT_NAME}_filter_node ${PROJECT_NAME}_marker_node DESTINATION lib/${PROJECT_NAME})
install(DIRECTORY include/ DESTINATION include)
install(DIRECTORY launch worlds DESTINATION share/${PROJECT_NAME})

if(BUILD_TESTING)
  find_package(ament_cmake_gtest REQUIRED)
  # Unit tests: the filter, the parameter, the node in-process on an isolated
  # domain id, and the marker conversion. No Gazebo.
  ament_add_gtest(${PROJECT_NAME}_test
    test/filter_test.cpp
    test/filter_node_test.cpp
    test/path_marker_test.cpp
    TIMEOUT 120
  )
  target_link_libraries(${PROJECT_NAME}_test ${PROJECT_NAME}_filter ${PROJECT_NAME}_marker)
  target_compile_options(${PROJECT_NAME}_test PRIVATE ${GAZEBO_SCENE_WARNINGS})
endif()

ament_package()
