cmake_minimum_required(VERSION 3.22)
project(ros2_publisher LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(ROS2_PUBLISHER_WARNINGS -Wall -Wextra -Wpedantic -Werror)

find_package(ament_cmake REQUIRED)
find_package(rclcpp REQUIRED)
find_package(builtin_interfaces REQUIRED)
find_package(ros2_publisher_msgs REQUIRED)
# From Conan (conanfile.py), through the conan_toolchain.cmake that
# ci/ros2-publisher.sh passes to colcon. cnats and nlohmann_json are used by
# the pipeline and the config (spec rows 4 and 5); found here so a broken
# wiring fails the build now.
find_package(protobuf REQUIRED CONFIG)
find_package(cnats REQUIRED CONFIG)
find_package(nlohmann_json REQUIRED CONFIG)

# The committed generated code of trajectory.v1 (scripts/generate-proto.sh):
# SYSTEM includes and no warnings as errors, it is not ours to lint.
file(GLOB TRAJECTORY_PROTO_SOURCES CONFIGURE_DEPENDS src/gen/trajectory/v1/*.pb.cc)
add_library(trajectory_proto STATIC ${TRAJECTORY_PROTO_SOURCES})
target_include_directories(trajectory_proto SYSTEM PUBLIC
  $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/src/gen>
)
target_link_libraries(trajectory_proto PUBLIC protobuf::libprotobuf)
set_target_properties(trajectory_proto PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_compile_options(trajectory_proto PRIVATE -w)

# The library: what the executable runs and what the tests exercise.
add_library(${PROJECT_NAME}_core
  src/network_config.cpp
  src/publisher_node.cpp
  src/to_ros.cpp
)
target_compile_options(${PROJECT_NAME}_core PRIVATE ${ROS2_PUBLISHER_WARNINGS})
target_include_directories(${PROJECT_NAME}_core PUBLIC
  $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
  $<INSTALL_INTERFACE:include>
)
target_link_libraries(${PROJECT_NAME}_core PUBLIC
  rclcpp::rclcpp
  ${builtin_interfaces_TARGETS}
  ${ros2_publisher_msgs_TARGETS}
  trajectory_proto
)

add_executable(${PROJECT_NAME}_node src/main.cpp)
target_link_libraries(${PROJECT_NAME}_node PRIVATE ${PROJECT_NAME}_core)
target_compile_options(${PROJECT_NAME}_node PRIVATE ${ROS2_PUBLISHER_WARNINGS})

install(TARGETS ${PROJECT_NAME}_core
  ARCHIVE DESTINATION lib
  LIBRARY DESTINATION lib
  RUNTIME DESTINATION bin
)
install(TARGETS ${PROJECT_NAME}_node DESTINATION lib/${PROJECT_NAME})
install(DIRECTORY include/ DESTINATION include)

if(BUILD_TESTING)
  find_package(ament_cmake_gtest REQUIRED)
  ament_add_gtest(${PROJECT_NAME}_test
    test/network_config_test.cpp
    test/publisher_node_test.cpp
    test/to_ros_test.cpp
  )
  target_link_libraries(${PROJECT_NAME}_test ${PROJECT_NAME}_core)
  target_compile_options(${PROJECT_NAME}_test PRIVATE ${ROS2_PUBLISHER_WARNINGS})
endif()

ament_package()
